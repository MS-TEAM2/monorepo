"""지하철역 좌표(역사마스터)를 DB(`subway_stations`)에 반영한다. A42 가까운 역(SCRUM-364).

기준: Notion 테이블 정의서 5장 `subway_stations`, 데이터 전처리 4장 `역사마스터`.

    # 받아서 정리만 해 보기 (DB 없이 보고만 출력)
    uv run python -m ai_core.ingest.stations --dry-run
    # DB에 반영 (SEOUL_OPENAPI_KEY, DATABASE_URL 환경 변수 필요)
    uv run python -m ai_core.ingest.stations

- 원천은 서울 열린데이터광장 `subwayStationMaster`이고 노선마다 한 행이다(2026-12-04 784행).
- 한 트랜잭션에서 전체를 교체한다. 실패하면 직전 성공본을 유지하고 `ingest_runs`에 남긴다.
- 좌표가 비었거나 숫자가 아닌 행은 빼고 `excluded_count`에 센다. 역사 ID가 겹치면 적재하지 않는다.
"""

import argparse
import json
import math
import os
import sys
import uuid
from dataclasses import dataclass

import pandas as pd
from sqlalchemy import Column, Engine, MetaData, Table, Text, Uuid, bindparam, func, update
from sqlalchemy.types import UserDefinedType

from ai_core.ingest.licenses import PAGE_SIZE, FetchError, _get_page
from ai_core.ingest.load import _now, ingest_runs, make_engine

SERVICE = "subwayStationMaster"
DATASET = "subway_stations"
# 원천 열 → 정리한 열
API_COLUMNS = {
    "BLDN_ID": "station_id",
    "BLDN_NM": "name",
    "ROUTE": "line",
    "LAT": "lat",
    "LOT": "lng",
}
COLUMNS = ["station_id", "name", "line", "lat", "lng"]


class _Point(UserDefinedType):
    cache_ok = True

    def get_col_spec(self, **kw) -> str:
        return "geometry(Point,4326)"


# 백엔드 마이그레이션(0012)이 만든 테이블. 테이블을 만들지는 않는다.
_meta = MetaData()
subway_stations = Table(
    "subway_stations",
    _meta,
    Column("station_id", Text, primary_key=True),
    Column("name", Text),
    Column("line", Text),
    Column("location", _Point),
    Column("ingest_run_id", Uuid),
)


@dataclass(frozen=True)
class CleanResult:
    stations: pd.DataFrame
    excluded_count: int


@dataclass(frozen=True)
class LoadSummary:
    run_id: uuid.UUID
    row_count: int
    excluded_count: int


# ---------- 받기 ----------
def fetch_api(api_key: str, timeout: float = 30) -> pd.DataFrame:
    """역사마스터를 끝까지 받는다. 하나라도 실패하면 전체 실패."""
    rows: list[dict] = []
    total = None
    for start in range(1, 10**9, PAGE_SIZE):
        body = _get_page(SERVICE, api_key, start, start + PAGE_SIZE - 1, timeout)
        total = int(body.get("list_total_count", 0)) if total is None else total
        page = body.get("row", [])
        rows.extend({k: r.get(k) for k in API_COLUMNS} for r in page)
        if len(rows) >= total or not page:
            break
    if len(rows) != total:
        raise FetchError(f"{SERVICE}: {total}건 중 {len(rows)}건만 받았습니다")
    return pd.DataFrame(rows, columns=list(API_COLUMNS), dtype=object).rename(columns=API_COLUMNS)


# ---------- 정리 ----------
def _coordinate(value, low: float, high: float) -> float | None:
    try:
        number = float(str(value).strip())
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) and low <= number <= high else None


def _text(value) -> str | None:
    if value is None or (not isinstance(value, str) and pd.isna(value)):
        return None
    text = str(value).strip()
    return text or None


def clean(raw: pd.DataFrame) -> CleanResult:
    """원천 행을 `subway_stations` 형식으로 바꾼다. 빈 응답과 겹치는 역사 ID는 실패다."""
    if raw.empty:
        # 빈 응답을 성공으로 기록하지 않는다. 직전 성공본을 지우지 않게 실패로 끝낸다.
        raise FetchError(f"{SERVICE}: 받은 행이 없습니다")
    frame = pd.DataFrame(
        {
            "station_id": raw["station_id"].map(_text),
            "name": raw["name"].map(_text),
            "line": raw["line"].map(_text),
            "lat": raw["lat"].map(lambda v: _coordinate(v, -90, 90)),
            "lng": raw["lng"].map(lambda v: _coordinate(v, -180, 180)),
        },
        columns=COLUMNS,
    )
    keep = frame.notna().all(axis=1)
    stations = frame[keep].reset_index(drop=True)
    duplicated = sorted(set(stations.loc[stations["station_id"].duplicated(), "station_id"]))
    if duplicated:
        raise FetchError(f"{SERVICE}: 역사 ID가 겹칩니다 {duplicated[:5]}")
    if stations.empty:
        raise FetchError(f"{SERVICE}: 좌표가 있는 행이 없습니다")
    return CleanResult(stations, int((~keep).sum()))


def report(result: CleanResult) -> dict:
    stations = result.stations
    return {
        "rows": len(stations),
        "excluded": result.excluded_count,
        "names": int(stations["name"].nunique()),
        "lines": int(stations["line"].nunique()),
    }


# ---------- 쓰기 ----------
def load(engine: Engine, result: CleanResult) -> LoadSummary:
    """전체를 교체한다. 실패하면 되돌리고 수집 이력을 failed로 남긴다."""
    run_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            ingest_runs.insert().values(
                id=run_id, dataset=DATASET, status="running", started_at=_now()
            )
        )
    rows = [{**rec, "ingest_run_id": run_id} for rec in result.stations[COLUMNS].to_dict("records")]
    insert = subway_stations.insert().values(
        location=func.ST_SetSRID(func.ST_MakePoint(bindparam("lng"), bindparam("lat")), 4326)
    )
    try:
        with engine.begin() as conn:
            conn.execute(subway_stations.delete())
            conn.execute(insert, rows)
            conn.execute(
                update(ingest_runs)
                .where(ingest_runs.c.id == run_id)
                .values(
                    status="succeeded",
                    base_date=_now().date(),
                    row_count=len(rows),
                    excluded_count=result.excluded_count,
                    finished_at=_now(),
                )
            )
    except Exception as e:
        with engine.begin() as conn:
            conn.execute(
                update(ingest_runs)
                .where(ingest_runs.c.id == run_id)
                # 예외 메시지에는 접속 정보가 섞일 수 있어 종류만 남긴다.
                .values(status="failed", error_code=type(e).__name__, finished_at=_now())
            )
        raise
    return LoadSummary(run_id, len(rows), result.excluded_count)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m ai_core.ingest.stations", description="지하철역 좌표(역사마스터) 수집"
    )
    parser.add_argument("--dry-run", action="store_true", help="DB에 반영하지 않고 보고만 출력")
    args = parser.parse_args(argv)
    api_key = os.environ.get("SEOUL_OPENAPI_KEY")
    if not api_key:
        parser.error("SEOUL_OPENAPI_KEY 환경 변수가 없습니다")
    url = None if args.dry_run else os.environ.get("DATABASE_URL")
    if not args.dry_run and not url:
        parser.error("DATABASE_URL 환경 변수가 없습니다 (DB 없이 보려면 --dry-run)")
    try:
        result = clean(fetch_api(api_key))
        out = {"status": "dry_run" if args.dry_run else "succeeded"} | report(result)
        if url:
            summary = load(make_engine(url), result)
            out["run_id"] = str(summary.run_id)
    except FetchError as e:
        print(json.dumps({"status": "failed", "error": str(e)}, ensure_ascii=False))
        return 1
    except Exception as e:  # 접속 정보가 섞일 수 있어 종류만 출력한다.
        print(json.dumps({"status": "failed", "error": type(e).__name__}, ensure_ascii=False))
        return 1
    print(json.dumps(out, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
