"""실제 PostGIS에서 A42 가까운 지하철역 쿼리를 확인한다 (SCRUM-364).

TEST_DATABASE_URL이 없으면 건너뛴다. 임시 DB를 만들어 마이그레이션을 적용하고 끝나면 지운다.
"""

import os
import uuid

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from app.db import normalize_database_url
from app.errors import AppError
from app.explore import service
from app.explore.schemas import NearestStation
from tests.explore.test_service_db import alembic, run

SERVER_URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not SERVER_URL, reason="TEST_DATABASE_URL이 없음 (PostGIS 필요)")

# 판정용 사각형 동 하나. 실제 경계가 아니다.
REGION = ("11140520", "소공동", "중구", (126.95, 37.55, 127.01, 37.60))
# 위도 37.566에서 경도 0.001도는 약 88m, 위도 0.001도는 약 111m다.
ORIGIN = (37.566, 126.978)
# (역사 ID, 이름, 노선, 위도 차이, 경도 차이)
STATIONS = [
    ("0151", "시청", "1호선", 0.0, 0.002),  # 약 176m
    ("0201", "시청", "2호선", 0.0, 0.003),  # 같은 이름, 1호선 행에서 약 88m: 환승역
    ("0202", "시청", "2호선", 0.0, 0.0035),  # 같은 노선이 두 행이어도 노선은 한 번
    ("9999", "시청", "경전철", 0.0, 0.009),  # 같은 이름이지만 1호선 행에서 약 616m: 다른 역
    ("0152", "종각", "1호선", 0.004, 0.0),  # 약 444m
]
# 가장 가까운 역에서 1,000m 넘게 떨어진 자리. 동 안이다.
FAR = (37.590, 126.955)


@pytest.fixture(scope="module")
def database_url():
    server = make_url(normalize_database_url(SERVER_URL))
    name = f"stations_test_{uuid.uuid4().hex[:12]}"
    admin = create_engine(server, isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f'CREATE DATABASE "{name}" TEMPLATE template0'))
    url = server.set(database=name).render_as_string(hide_password=False)
    try:
        alembic(url, "upgrade", "head")
        seed(url)
        yield url
    finally:
        with admin.connect() as connection:
            connection.execute(text(f'DROP DATABASE "{name}" WITH (FORCE)'))
        admin.dispose()


def seed(url: str) -> None:
    engine = create_engine(url)
    code, dong, gu, (x1, y1, x2, y2) = REGION
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO regions (dong_code, dong_name, gu_name, boundary, boundary_version, "
                "is_active) VALUES (:code, :dong, :gu, "
                "ST_Multi(ST_MakeEnvelope(:x1, :y1, :x2, :y2, 4326)), '2026-10-01', true)"
            ),
            {"code": code, "dong": dong, "gu": gu, "x1": x1, "y1": y1, "x2": x2, "y2": y2},
        )
        run_id = connection.execute(
            text(
                "INSERT INTO ingest_runs (id, dataset, status, base_date, started_at) VALUES "
                "(gen_random_uuid(), 'subway_stations', 'succeeded', '2026-12-04', now()) "
                "RETURNING id"
            )
        ).scalar_one()
        lat, lng = ORIGIN
        for station_id, name, line, dlat, dlng in STATIONS:
            connection.execute(
                text(
                    "INSERT INTO subway_stations (station_id, name, line, location, ingest_run_id) "
                    "VALUES (:id, :name, :line, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326), :run)"
                ),
                {
                    "id": station_id,
                    "name": name,
                    "line": line,
                    "lat": lat + dlat,
                    "lng": lng + dlng,
                    "run": run_id,
                },
            )
    engine.dispose()


def nearest(url, point):
    lat, lng = point
    return run(url, lambda db: service.nearest_station(db, lat, lng)).station


def test_nearest_station_groups_transfer_lines_of_the_same_name(database_url):
    station = nearest(database_url, ORIGIN)

    assert station == NearestStation(
        name="시청", lines=["1호선", "2호선"], distance_m=station.distance_m, walk_minutes=3
    )
    # 경도 0.002도 ≈ 176m. 거리는 PostGIS geography 값을 정수로 반올림한다.
    assert 170 <= station.distance_m <= 180


def test_nearest_station_picks_the_closer_station(database_url):
    lat, lng = ORIGIN
    # 종각 바로 옆
    station = nearest(database_url, (lat + 0.004, lng + 0.0001))

    assert station.name == "종각"
    assert station.lines == ["1호선"]
    assert station.distance_m < 20
    assert station.walk_minutes == 1


def test_nothing_within_1000m_is_null(database_url):
    assert nearest(database_url, FAR) is None


def test_outside_seoul_is_400(database_url):
    with pytest.raises(AppError) as raised:
        nearest(database_url, (37.40, 127.10))

    assert raised.value.status == 400
    assert raised.value.code == "out_of_service_area"
