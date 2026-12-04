"""행정동 코드 매핑표를 DB(`region_code_mappings`)에 반영한다.

기준: Notion 테이블 정의서 4장, 데이터 전처리 5장.

매핑표는 `ai_core.ingest.regions`의 `build_mappings`·`validate`로 만든다. 입력은 DB에 이미 있는
`stat_regions`(상권 통계의 동 코드)와 `regions`(현재 행정동)이라 원천 파일이 없어도 된다.

- 기본 키(source_code, dong_code, valid_from)로 덮어쓴다. 다시 실행해도 행이 늘지 않는다.
- 검증에서 문제가 나오면 아무것도 쓰지 않는다. 한 트랜잭션이라 중간에 실패하면 되돌린다.
- 이번 매핑표에 없는 기존 행은 지우지 않고 보고에만 남긴다.
- `ingest_runs`의 dataset 목록에 이 테이블이 없어 수집 이력은 남기지 않는다.
"""

import pandas as pd
from sqlalchemy import CHAR, Column, Engine, MetaData, Table, Text, func, select, union_all
from sqlalchemy.dialects.postgresql import insert

from ai_core.ingest.area_load import TABLES, stat_regions
from ai_core.ingest.load import regions
from ai_core.ingest.regions import MAPPING_COLUMNS, build_mappings, double_count, validate

# 백엔드 마이그레이션(0002)이 만든 테이블 중 여기서 쓰는 열만 적는다. 테이블을 만들지는 않는다.
_meta = MetaData()
region_code_mappings = Table(
    "region_code_mappings",
    _meta,
    Column("source_code", CHAR(8), primary_key=True),
    Column("dong_code", CHAR(8), primary_key=True),
    Column("valid_from", CHAR(5), primary_key=True),
    Column("valid_to", CHAR(5)),
    Column("relation", Text),
    Column("note", Text),
)
KEY = ["source_code", "dong_code", "valid_from"]
VALUE_COLUMNS = ["valid_to", "relation", "note"]


class MappingProblems(Exception):
    """검증에서 문제가 나와 적재하지 않았다. `report`에 문제 목록이 있다."""

    def __init__(self, report: dict):
        super().__init__(", ".join(report["problems"]))
        self.report = report


# ---------- 읽기 ----------
def read_stat_codes(engine: Engine) -> pd.DataFrame:
    """`stat_regions`의 동 코드와 이름, 통계 3종에 처음·마지막으로 나온 분기."""
    seen = union_all(*(select(t.c.source_code, t.c.quarter) for t in TABLES.values())).subquery()
    quarters = (
        select(
            seen.c.source_code,
            func.min(seen.c.quarter).label("first_quarter"),
            func.max(seen.c.quarter).label("last_quarter"),
        )
        .group_by(seen.c.source_code)
        .subquery()
    )
    query = (
        select(
            stat_regions.c.source_code,
            stat_regions.c.name,
            quarters.c.first_quarter,
            quarters.c.last_quarter,
        )
        .join(quarters, quarters.c.source_code == stat_regions.c.source_code, isouter=True)
        .order_by(stat_regions.c.source_code)
    )
    with engine.connect() as conn:
        rows = conn.execute(query).all()
    return pd.DataFrame(
        rows, columns=["source_code", "name", "first_quarter", "last_quarter"], dtype=object
    )


def read_current_dongs(engine: Engine) -> pd.DataFrame:
    """`regions`에서 현재(is_active) 행정동. 경계 도형은 읽지 않는다."""
    query = (
        select(regions.c.dong_code, regions.c.gu_name, regions.c.dong_name)
        .where(regions.c.is_active)
        .order_by(regions.c.dong_code)
    )
    with engine.connect() as conn:
        rows = conn.execute(query).all()
    return pd.DataFrame(rows, columns=["dong_code", "gu_name", "dong_name"], dtype=object)


def read_latest_store_counts(engine: Engine) -> pd.DataFrame:
    """분동 중복 합산 검증용: 점포 통계의 가장 최근 분기, 동별 점포 수 합계(모든 업종)."""
    t = TABLES["region_store_stats"]
    latest = select(func.max(t.c.quarter)).scalar_subquery()
    query = (
        select(t.c.quarter, t.c.source_code, func.sum(t.c.store_count).label("store_count"))
        .where(t.c.quarter == latest)
        .group_by(t.c.quarter, t.c.source_code)
    )
    with engine.connect() as conn:
        rows = conn.execute(query).all()
    frame = pd.DataFrame(rows, columns=["quarter", "source_code", "store_count"], dtype=object)
    frame["store_count"] = pd.to_numeric(frame["store_count"])
    return frame


# ---------- 계획 ----------
def plan(engine: Engine) -> tuple[pd.DataFrame, dict]:
    """DB에서 매핑표를 만들고 검증 보고를 돌려준다. 쓰지는 않는다."""
    stat_codes = read_stat_codes(engine)
    current = read_current_dongs(engine)
    no_quarter = stat_codes[stat_codes["first_quarter"].isna()]
    mappings = build_mappings(stat_codes[stat_codes["first_quarter"].notna()], current)
    report = validate(mappings, stat_codes, current)
    if not no_quarter.empty:
        # 통계 행이 하나도 없는 동 코드는 valid_from을 알 수 없어 매핑하지 않는다.
        report["problems"]["source_codes_without_stats"] = sorted(no_quarter["source_code"])
    counts = read_latest_store_counts(engine)
    if not counts.empty:
        report["double_count"] = {"quarter": counts["quarter"].iloc[0]} | double_count(
            counts, mappings, "store_count"
        )
        if report["double_count"]["aggregate_extra"] != 0:
            report["problems"]["aggregate_double_count"] = [
                report["double_count"]["aggregate_extra"]
            ]
    return mappings, report


# ---------- 쓰기 ----------
def _records(mappings: pd.DataFrame) -> list[dict]:
    return [
        {k: (None if pd.isna(v) else v) for k, v in rec.items()}
        for rec in mappings[MAPPING_COLUMNS].to_dict("records")
    ]


def load(engine: Engine, mappings: pd.DataFrame, report: dict) -> dict:
    """매핑표를 반영한다. 검증 문제가 있으면 쓰지 않고 `MappingProblems`를 올린다."""
    if report["problems"]:
        raise MappingProblems(report)
    rows = _records(mappings)
    new_keys = {(r["source_code"], r["dong_code"], r["valid_from"]) for r in rows}
    with engine.begin() as conn:
        existing = {
            tuple(r) for r in conn.execute(select(*(region_code_mappings.c[k] for k in KEY))).all()
        }
        stmt = insert(region_code_mappings)
        conn.execute(
            stmt.on_conflict_do_update(
                index_elements=KEY, set_={c: stmt.excluded[c] for c in VALUE_COLUMNS}
            ),
            rows,
        )
        total = conn.scalar(select(func.count()).select_from(region_code_mappings))
    return {
        "upserted": len(rows),
        "table_rows": total,
        "not_in_new_mapping": sorted(existing - new_keys),
    }


def to_sql(mappings: pd.DataFrame) -> str:
    """psql에서 실행할 적재문. 코드는 `load`와 같은 키·갱신 열로 덮어쓴다.

    운영 DB는 접속 권한이 있는 곳(Cloud Shell)에서 이 파일을 실행한다. 한 트랜잭션이고 오류가 나면
    멈춘다. 실행 결과로 행 수와 관계별 분포를 바로 확인한다.
    """

    def literal(v) -> str:
        if v is None:
            return "NULL"
        return "'" + str(v).replace("'", "''") + "'"

    values = ",\n".join(
        "  (" + ", ".join(literal(r[c]) for c in MAPPING_COLUMNS) + ")" for r in _records(mappings)
    )
    sets = ",\n  ".join(f"{c} = EXCLUDED.{c}" for c in VALUE_COLUMNS)
    return (
        "\\set ON_ERROR_STOP on\n"
        "BEGIN;\n"
        f"INSERT INTO region_code_mappings ({', '.join(MAPPING_COLUMNS)}) VALUES\n{values}\n"
        f"ON CONFLICT ({', '.join(KEY)}) DO UPDATE SET\n  {sets};\n"
        "SELECT relation, count(*) AS rows, count(DISTINCT dong_code) AS dongs\n"
        "FROM region_code_mappings GROUP BY relation ORDER BY relation;\n"
        "SELECT count(*) AS active_dongs_without_mapping FROM regions r\n"
        "WHERE r.is_active AND NOT EXISTS (\n"
        "  SELECT 1 FROM region_code_mappings m WHERE m.dong_code = r.dong_code);\n"
        "COMMIT;\n"
    )
