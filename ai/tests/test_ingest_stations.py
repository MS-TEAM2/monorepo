"""지하철역 좌표(역사마스터) 수집 (SCRUM-364).

정리·받기는 DB 없이, 반영은 TEST_DATABASE_URL이 있을 때만 확인한다.
"""

import os
import subprocess
import sys
import uuid
from pathlib import Path

import pandas as pd
import pytest
from sqlalchemy.exc import IntegrityError

from ai_core.ingest import stations
from ai_core.ingest.licenses import FetchError


def raw(rows: list[tuple]) -> pd.DataFrame:
    return pd.DataFrame(rows, columns=stations.COLUMNS, dtype=object)


# 서울 열린데이터광장 subwayStationMaster 응답과 같은 모양(2026-12-04 샘플 키 호출)
SAMPLE = [
    ("0150", "서울역", "1호선", "37.556228", "126.972135"),
    ("0151", "시청", "1호선", "37.565715", "126.977088"),
    ("0201", "시청", "2호선", "37.563590", "126.975407"),
]


def test_clean_keeps_one_row_per_line_and_reports_counts():
    result = stations.clean(raw(SAMPLE))

    assert result.excluded_count == 0
    assert result.stations["station_id"].tolist() == ["0150", "0151", "0201"]
    assert result.stations.loc[1, "lat"] == pytest.approx(37.565715)
    assert stations.report(result) == {"rows": 3, "excluded": 0, "names": 2, "lines": 2}


@pytest.mark.parametrize(
    "bad",
    [
        ("X1", "빈 위도", "1호선", "", "126.97"),
        ("X2", "글자 경도", "1호선", "37.5", "abc"),
        ("X3", "범위 밖", "1호선", "137.5", "126.97"),
        ("X4", "무한대", "1호선", "inf", "126.97"),
        ("X5", "   ", "1호선", "37.5", "126.97"),  # 이름 없음
        (None, "ID 없음", "1호선", "37.5", "126.97"),
        ("X7", "노선 없음", None, "37.5", "126.97"),
    ],
)
def test_rows_without_usable_values_are_excluded_and_counted(bad):
    result = stations.clean(raw([*SAMPLE, bad]))

    assert len(result.stations) == 3
    assert result.excluded_count == 1


def test_text_is_trimmed():
    result = stations.clean(raw([(" 0150 ", " 서울역 ", " 1호선 ", " 37.55 ", " 126.97 ")]))

    assert result.stations.iloc[0][["station_id", "name", "line"]].tolist() == [
        "0150",
        "서울역",
        "1호선",
    ]


@pytest.mark.parametrize(
    "rows",
    [
        [],  # 빈 응답을 성공으로 기록하면 직전 성공본이 지워진다
        [("X1", "좌표 없음", "1호선", None, None)],
        [SAMPLE[0], SAMPLE[0]],  # 역사 ID가 겹친다
    ],
)
def test_unusable_responses_fail(rows):
    with pytest.raises(FetchError):
        stations.clean(raw(rows))


def page(rows: list[dict], total: int) -> dict:
    return {"list_total_count": total, "RESULT": {"CODE": "INFO-000"}, "row": rows}


def api_row(station_id: str) -> dict:
    return {"BLDN_ID": station_id, "BLDN_NM": "역", "ROUTE": "1호선", "LAT": "37.5", "LOT": "127"}


def test_fetch_reads_every_page_and_renames_columns(monkeypatch):
    calls = []
    pages = {1: [api_row(str(i)) for i in range(1000)], 1001: [api_row("x")]}

    def fake(service, key, start, end, timeout):
        calls.append((service, start, end))
        return page(pages[start], 1001)

    monkeypatch.setattr(stations, "_get_page", fake)

    frame = stations.fetch_api("key")

    assert calls == [("subwayStationMaster", 1, 1000), ("subwayStationMaster", 1001, 2000)]
    assert len(frame) == 1001
    assert frame.columns.tolist() == stations.COLUMNS


def test_fetch_fails_when_rows_are_missing(monkeypatch):
    # 첫 쪽만 1건이고 다음 쪽은 비어 있다
    monkeypatch.setattr(
        stations,
        "_get_page",
        lambda service, key, start, *a: page([api_row("1")] if start == 1 else [], 3),
    )

    with pytest.raises(FetchError, match="3건 중 1건"):
        stations.fetch_api("key")


def test_cli_needs_the_api_key_and_database(monkeypatch):
    monkeypatch.delenv("SEOUL_OPENAPI_KEY", raising=False)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    with pytest.raises(SystemExit) as exit_info:
        stations.main([])
    assert exit_info.value.code == 2

    monkeypatch.setenv("SEOUL_OPENAPI_KEY", "key")
    with pytest.raises(SystemExit) as exit_info:
        stations.main([])
    assert exit_info.value.code == 2


def test_cli_dry_run_reports_without_database(monkeypatch, capsys):
    monkeypatch.setenv("SEOUL_OPENAPI_KEY", "key")
    monkeypatch.setattr(stations, "fetch_api", lambda key: raw(SAMPLE))
    monkeypatch.setattr(stations, "load", lambda *a: pytest.fail("dry-run은 쓰지 않는다"))

    assert stations.main(["--dry-run"]) == 0
    assert '"status": "dry_run"' in capsys.readouterr().out


def test_cli_failure_does_not_print_secrets(monkeypatch, capsys):
    monkeypatch.setenv("SEOUL_OPENAPI_KEY", "secret-key")
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:secret-pw@127.0.0.1:1/x")
    monkeypatch.setattr(stations, "fetch_api", lambda key: raw(SAMPLE))

    assert stations.main([]) == 1
    out = capsys.readouterr().out
    assert '"status": "failed"' in out
    assert "secret" not in out


# ---------- DB ----------
SERVER_URL = os.environ.get("TEST_DATABASE_URL")
REPO_ROOT = Path(__file__).resolve().parents[2]
needs_db = pytest.mark.skipif(not SERVER_URL, reason="TEST_DATABASE_URL이 없음 (PostGIS 필요)")


@pytest.fixture
def engine():
    """서버에 임시 DB를 만들어 백엔드 마이그레이션을 적용하고, 끝나면 지운다."""
    from sqlalchemy import text
    from sqlalchemy.engine import make_url

    from ai_core.ingest.load import make_engine

    server = make_engine(SERVER_URL)
    name = f"test_stations_{uuid.uuid4().hex[:8]}"
    with server.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text(f'CREATE DATABASE "{name}"'))
    db_url = make_url(server.url).set(database=name).render_as_string(hide_password=False)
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


def table(engine) -> list[tuple]:
    from sqlalchemy import text

    with engine.connect() as conn:
        return conn.execute(
            text(
                "SELECT station_id, name, line, round(ST_Y(location)::numeric, 6), "
                "round(ST_X(location)::numeric, 6), ST_SRID(location) "
                "FROM subway_stations ORDER BY station_id"
            )
        ).all()


def runs(engine) -> list[tuple]:
    from sqlalchemy import text

    with engine.connect() as conn:
        return conn.execute(
            text(
                "SELECT status, row_count, excluded_count, error_code FROM ingest_runs "
                "WHERE dataset = 'subway_stations' ORDER BY started_at"
            )
        ).all()


@needs_db
def test_load_writes_points_and_records_the_run(engine):
    from decimal import Decimal

    result = stations.clean(raw([*SAMPLE, ("X1", "좌표 없음", "1호선", "", "")]))
    summary = stations.load(engine, result)

    assert summary.row_count == 3
    assert summary.excluded_count == 1
    assert table(engine)[1] == (
        "0151",
        "시청",
        "1호선",
        Decimal("37.565715"),
        Decimal("126.977088"),
        4326,
    )
    assert runs(engine) == [("succeeded", 3, 1, None)]


@needs_db
def test_load_replaces_everything(engine):
    stations.load(engine, stations.clean(raw(SAMPLE)))
    stations.load(
        engine, stations.clean(raw([("0152", "종각", "1호선", "37.570161", "126.982923")]))
    )

    assert [row[0] for row in table(engine)] == ["0152"]
    assert [row[:2] for row in runs(engine)] == [("succeeded", 3), ("succeeded", 1)]


@needs_db
def test_failed_load_keeps_previous_rows_and_records_failure(engine):
    stations.load(engine, stations.clean(raw(SAMPLE)))
    # 같은 역사 ID 두 행을 끼워 넣어 쓰는 도중 기본 키 위반으로 실패시킨다(clean은 이를 막는다)
    broken = stations.clean(raw(SAMPLE))
    broken = stations.CleanResult(
        pd.concat([broken.stations, broken.stations.iloc[[0]]], ignore_index=True), 0
    )

    with pytest.raises(IntegrityError):
        stations.load(engine, broken)

    assert [row[0] for row in table(engine)] == ["0150", "0151", "0201"]
    assert runs(engine)[-1][0] == "failed"
    assert runs(engine)[-1][3] == "IntegrityError"
