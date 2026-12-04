"""행정동 매핑표 DB 적재: 입력·검증·SQL 생성(DB 없이)과 반영(TEST_DATABASE_URL이 있을 때만).

데이터는 모두 가짜 값이다. 코드만 `regions.CHANGES`에 있는 실제 변경 코드를 쓴다.
"""

import os
import subprocess
import sys
import uuid
from pathlib import Path

import pandas as pd
import pytest

from ai_core.ingest import region_map_load, regions
from ai_core.ingest.regions import MAPPING_COLUMNS, SAME, SPLIT

# ---------- DB 없이 ----------
FAKE = pd.DataFrame(
    [
        ["11111111", "11111111", "20211", None, SAME, None],
        ["22222222", "22222223", "20221", None, SAME, "홍길동's 동 100% 일치"],
    ],
    columns=MAPPING_COLUMNS,
)


def test_sql_is_one_transaction_that_stops_on_error_and_checks_result():
    sql = region_map_load.to_sql(FAKE)

    assert sql.startswith("\\set ON_ERROR_STOP on\nBEGIN;\n")
    assert sql.rstrip().endswith("COMMIT;")
    assert "ON CONFLICT (source_code, dong_code, valid_from) DO UPDATE" in sql
    assert "active_dongs_without_mapping" in sql


def test_sql_quotes_text_and_writes_null():
    sql = region_map_load.to_sql(FAKE)

    assert "('11111111', '11111111', '20211', NULL, 'same', NULL)" in sql
    assert "'홍길동''s 동 100% 일치'" in sql


def test_load_refuses_before_touching_the_database_when_there_are_problems():
    report = {"problems": {"unmapped_source_codes": ["11111111"]}}

    with pytest.raises(region_map_load.MappingProblems) as error:
        region_map_load.load(None, FAKE, report)  # 엔진을 쓰기 전에 거절해야 한다

    assert error.value.report is report


def test_options_are_checked_before_anything_runs(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    for argv in (
        [],  # 입력 없음
        ["--from-db", "--stats-dir", "x"],  # 두 입력 방식을 섞음
        ["--apply", "--stats-dir", "a", "--dongs", "b"],  # 파일 입력으로는 DB에 쓰지 않음
        ["--from-db"],  # DATABASE_URL 없음
    ):
        with pytest.raises(SystemExit) as exit_info:
            regions.main(argv)
        assert exit_info.value.code == 2


# ---------- DB ----------
SERVER_URL = os.environ.get("TEST_DATABASE_URL")
REPO_ROOT = Path(__file__).resolve().parents[2]
needs_db = pytest.mark.skipif(not SERVER_URL, reason="TEST_DATABASE_URL이 없음 (PostGIS 필요)")

# 통계 코드 5개가 현재 동 7개로 이어진다. 앞 4개는 regions.CHANGES에 있는 실제 변경이다.
STAT_CODES = {
    "11110515": ("가동", "20211"),  # 코드가 같아 same
    "11680740": ("일원2동", "20212"),  # → 11680675
    "11740520": ("상일동", "20211"),  # → 11740525
    "11740515": ("강일동", "20221"),  # → 11740515, 11740526 (split)
    "11230536": ("용신동", "20211"),  # → 11230515, 11230533 (split)
}
DONGS = ["11110515", "11680675", "11740525", "11740515", "11740526", "11230515", "11230533"]
SQUARE = "MULTIPOLYGON(((127 37, 127.01 37, 127.01 37.01, 127 37.01, 127 37)))"


@pytest.fixture
def engine():
    """서버에 임시 DB를 만들어 백엔드 마이그레이션을 적용하고, 끝나면 지운다."""
    from sqlalchemy import text
    from sqlalchemy.engine import make_url

    from ai_core.ingest.load import make_engine

    server = make_engine(SERVER_URL)
    name = f"test_regmap_{uuid.uuid4().hex[:8]}"
    with server.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text(f'CREATE DATABASE "{name}"'))
    url = make_url(server.url).set(database=name)
    db_url = url.render_as_string(hide_password=False)
    done = subprocess.run(
        [sys.executable, "-m", "alembic", "-c", "backend/alembic.ini", "upgrade", "head"],
        cwd=REPO_ROOT,
        env={**os.environ, "DATABASE_URL": db_url},
        capture_output=True,
        text=True,
    )
    assert done.returncode == 0, done.stdout + done.stderr
    eng = make_engine(db_url)
    try:
        yield eng
    finally:
        eng.dispose()
        with server.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        server.dispose()


@pytest.fixture
def seeded(engine):
    from sqlalchemy import text

    from ai_core.ingest.load import _upsert_categories

    run_id = uuid.uuid4()
    with engine.begin() as conn:
        _upsert_categories(conn)
        conn.execute(
            text(
                "INSERT INTO ingest_runs (id, dataset, status, started_at) "
                "VALUES (:id, 'region_store_stats', 'succeeded', now())"
            ),
            {"id": run_id},
        )
        for code in DONGS:
            conn.execute(
                text(
                    "INSERT INTO regions (dong_code, dong_name, gu_name, boundary, "
                    "boundary_version, is_active) VALUES (:code, :name, '가상구', "
                    "ST_Multi(ST_GeomFromText(:wkt, 4326)), '2026-10-01', true)"
                ),
                {"code": code, "name": f"동{code[-3:]}", "wkt": SQUARE},
            )
        for code, (name, first_quarter) in STAT_CODES.items():
            conn.execute(
                text("INSERT INTO stat_regions (source_code, name) VALUES (:c, :n)"),
                {"c": code, "n": name},
            )
            for quarter in sorted({first_quarter, "20254"}):
                conn.execute(
                    text(
                        "INSERT INTO region_store_stats (quarter, source_code, category_id, "
                        "similar_store_count, store_count, franchise_count, ingest_run_id) "
                        "VALUES (:q, :c, 'korean', 10, 10, 1, :run)"
                    ),
                    {"q": quarter, "c": code, "run": run_id},
                )
    return engine


def table_rows(engine) -> list[tuple]:
    from sqlalchemy import text

    with engine.connect() as conn:
        return [
            tuple(r)
            for r in conn.execute(
                text(
                    "SELECT source_code, dong_code, valid_from, valid_to, relation, note "
                    "FROM region_code_mappings ORDER BY source_code, dong_code, valid_from"
                )
            )
        ]


@needs_db
def test_every_active_dong_is_mapped_with_first_quarter_as_valid_from(seeded):
    mappings, report = region_map_load.plan(seeded)

    assert report["problems"] == {}
    assert set(mappings["dong_code"]) == set(DONGS)
    assert report["relations"] == {SAME: 3, SPLIT: 4}
    first = mappings.drop_duplicates("source_code").set_index("source_code")["valid_from"]
    assert first.to_dict() == {code: q for code, (_, q) in STAT_CODES.items()}


@needs_db
def test_mapping_to_an_inactive_dong_is_reported_and_not_loaded(seeded):
    from sqlalchemy import text

    with seeded.begin() as conn:
        conn.execute(text("UPDATE regions SET is_active = false WHERE dong_code = '11230533'"))
    # 변경표가 가리키는 동이 현재 동이 아니면 조용히 넘기지 않고 문제로 보고한다.
    mappings, report = region_map_load.plan(seeded)

    assert report["problems"]["unknown_dong_codes"] == ["11230533"]
    with pytest.raises(region_map_load.MappingProblems):
        region_map_load.load(seeded, mappings, report)
    assert table_rows(seeded) == []


@needs_db
def test_loading_twice_leaves_the_same_rows(seeded):
    mappings, report = region_map_load.plan(seeded)

    first = region_map_load.load(seeded, mappings, report)
    after_first = table_rows(seeded)
    second = region_map_load.load(seeded, mappings, report)

    assert first["upserted"] == second["upserted"] == len(DONGS)
    assert first["table_rows"] == second["table_rows"] == len(DONGS)
    assert table_rows(seeded) == after_first
    assert {row[1] for row in after_first} == set(DONGS)  # 현재 동 7개가 모두 매핑됨


@needs_db
def test_loading_overwrites_values_and_keeps_rows_missing_from_the_new_table(seeded):
    from sqlalchemy import text

    mappings, report = region_map_load.plan(seeded)
    region_map_load.load(seeded, mappings, report)
    with seeded.begin() as conn:
        conn.execute(text("UPDATE region_code_mappings SET note = '손으로 바꾼 값'"))
        conn.execute(
            text(
                "INSERT INTO region_code_mappings (source_code, dong_code, valid_from, relation) "
                "VALUES ('11110515', '11680675', '20211', 'same')"
            )
        )

    result = region_map_load.load(seeded, mappings, report)

    assert result["not_in_new_mapping"] == [("11110515", "11680675", "20211")]
    rows = table_rows(seeded)
    assert ("11110515", "11680675", "20211", None, "same", None) in rows  # 지우지 않음
    expected = {
        (r["source_code"], r["dong_code"], r["valid_from"]): (
            None if pd.isna(r["note"]) else r["note"]
        )
        for r in mappings.to_dict("records")
    }
    assert {row[:3]: row[5] for row in rows if row[:3] in expected} == expected  # 값은 되돌아옴


@needs_db
def test_problems_write_nothing(seeded):
    from sqlalchemy import text

    with seeded.begin() as conn:
        conn.execute(
            text("INSERT INTO stat_regions (source_code, name) VALUES ('99999999', '통계없음')")
        )
    mappings, report = region_map_load.plan(seeded)

    assert report["problems"]["source_codes_without_stats"] == ["99999999"]
    with pytest.raises(region_map_load.MappingProblems):
        region_map_load.load(seeded, mappings, report)
    assert table_rows(seeded) == []


@needs_db
def test_generated_sql_gives_the_same_rows_as_load(seeded):
    from sqlalchemy import text

    mappings, report = region_map_load.plan(seeded)
    sql = region_map_load.to_sql(mappings)
    insert = sql[sql.index("INSERT") : sql.index(";\n", sql.index("INSERT")) + 1]

    for _ in range(2):  # psql 실행도 다시 해도 행이 늘지 않아야 한다
        # SQLAlchemy는 '%'를 자리표시자로 해석하므로, psql처럼 값 없이 드라이버로 바로 보낸다.
        with seeded.connect() as conn:
            conn.connection.driver_connection.execute(insert)
            conn.connection.driver_connection.commit()
    by_sql = table_rows(seeded)
    with seeded.begin() as conn:
        conn.execute(text("DELETE FROM region_code_mappings"))
    region_map_load.load(seeded, mappings, report)

    assert by_sql == table_rows(seeded)
    assert len(by_sql) == len(DONGS)


@needs_db
def test_cli_reports_without_writing_and_applies_on_request(seeded, monkeypatch, capsys, tmp_path):
    import json

    monkeypatch.setenv("DATABASE_URL", seeded.url.render_as_string(hide_password=False))
    sql_path = tmp_path / "mapping.sql"

    assert regions.main(["--from-db", "--sql-out", str(sql_path)]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["mapping_rows"] == len(DONGS)
    assert "applied" not in report
    assert table_rows(seeded) == []  # 보고만 했다
    assert sql_path.read_text(encoding="utf-8").startswith("\\set ON_ERROR_STOP on")

    for _ in range(2):
        assert regions.main(["--from-db", "--apply"]) == 0
        report = json.loads(capsys.readouterr().out)
        assert report["applied"]["table_rows"] == len(DONGS)
    assert len(table_rows(seeded)) == len(DONGS)
