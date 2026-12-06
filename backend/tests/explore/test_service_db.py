"""실제 PostGIS에서 A03 업종 목록, A04 행정동 판정, A05 주변 매장, A07 반경 지표, A38 경계 쿼리를
확인한다.

TEST_DATABASE_URL이 없으면 건너뛴다. 그 서버에 임시 DB를 새로 만들어 마이그레이션을 적용하고
끝나면 지운다. 주소에 있는 DB의 내용은 바꾸지 않는다.
"""

import asyncio
import json
import math
import os
import subprocess
import sys
import uuid
from datetime import date
from itertools import pairwise
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from app.db import create_engine as create_async_engine
from app.db import create_session_factory, normalize_database_url
from app.errors import AppError
from app.explore import service

SERVER_URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not SERVER_URL, reason="TEST_DATABASE_URL이 없음 (PostGIS 필요)")

REPO_ROOT = Path(__file__).resolve().parents[3]

# 실제 경계가 아니라 판정을 확인하려는 사각형이다. 두 동은 경도 126.97에서 맞닿는다.
REGIONS = [
    ("11110515", "청운효자동", "종로구", (126.96, 37.58, 126.97, 37.59), True),
    ("11110530", "사직동", "종로구", (126.97, 37.58, 126.98, 37.59), True),
    # 없어진 동은 지우지 않고 false로 둔다. 판정에 쓰지 않아야 한다.
    ("11110999", "없어진동", "종로구", (126.96, 37.57, 126.98, 37.58), False),
    # A07 행정동 지표용. 상권 자료의 한 동(11110540)이 두 동으로 나뉘었다.
    ("11110540", "나뉜동1", "종로구", (126.98, 37.60, 126.99, 37.61), True),
    ("11110550", "나뉜동2", "종로구", (126.99, 37.60, 127.00, 37.61), True),
]
CATEGORIES = [
    ("korean", "한식", 1, True),
    ("cafe", "카페", 9, True),
    ("chinese", "중식", 2, True),
    ("retired", "쓰지 않는 업종", 3, False),
    ("bakery", "제과점", 5, True),
]

# A05 중심. 청운효자동 안이다. 위도 37.585에서 경도 0.001도는 약 88m다.
CENTER = (37.585, 126.965)
# (수집, 상태) 기준일. 일반음식점 11-05, 휴게음식점 11-23(이전 성공 11-01), 제과점은 실패만 있다.
INGEST_RUNS = [
    ("general", "stores_general", "succeeded", "2026-11-05"),
    ("rest", "stores_rest", "succeeded", "2026-11-23"),
    ("rest_old", "stores_rest", "succeeded", "2026-11-01"),
    ("bakery", "stores_bakery", "failed", None),
]
MAPPINGS = [
    ("general", "한식", "korean"),
    ("general", "까페", "cafe"),
    ("rest", "커피숍", "cafe"),
    ("rest", "중국식", "chinese"),
    ("bakery", "제과점영업", "bakery"),
]
# (원천, 관리번호, 상호, 업종, 상태, 인허가일, 경도 차이, 위도 차이, 수집)
STORES = [
    ("general", "A", "가까운 한식", "korean", "open", "2023-03-01", 0.0005, 0, "general"),
    ("general", "B", "동쪽 카페", "cafe", "open", "2024-01-01", 0.001, 0, "general"),
    # 같은 자리의 두 매장은 거리가 같으므로 ID 순(general:D → general:E)이다.
    ("general", "E", "같은 자리 2", "cafe", "open", None, 0.002, 0, "general"),
    ("general", "D", None, "cafe", "open", "2021-07-01", 0.002, 0, "general"),
    ("rest", "C", "휴게 카페", "cafe", "open", "2022-05-05", 0, 0.003, "rest"),
    # 반경 500m 밖, 1km 안(약 880m)
    ("general", "F", "먼 한식", "korean", "open", "2020-01-01", 0.01, 0, "general"),
    # 아래는 모두 빠져야 한다: 폐업, 기타 상태, 미분류, 좌표 없음
    ("general", "X1", "폐업", "korean", "closed", "2019-01-01", 0.0003, 0, "general"),
    ("general", "X2", "기타", "korean", "other", "2019-01-01", 0.0003, 0, "general"),
    ("general", "X3", "미분류", None, "open", "2019-01-01", 0.0003, 0, "general"),
    ("general", "X4", "좌표 없음", "korean", "open", "2019-01-01", None, None, "general"),
]

# A07 반경 지표용 자리. A05 중심에서 약 2.6km 떨어져 서로 영향을 주지 않는다.
# 중식(휴게음식점)의 기준일은 2026-11-23이므로 최근 1년은 2025-11-24 ~ 2026-11-23이다.
FAR = (37.585, 126.995)
# (원천, 관리번호, 업종, 상태, 인허가일, 폐업일, 경도 차이, 수집)
FAR_STORES = [
    # 약 88m
    ("rest", "I1", "chinese", "open", "2026-01-10", None, 0.001, "rest"),
    ("rest", "I2", "chinese", "open", "2026-11-23", None, 0.001, "rest"),  # 기준일 당일: 포함
    ("rest", "I3", "chinese", "closed", "2026-03-01", "2026-06-01", 0.001, "rest"),
    ("rest", "I4", "chinese", "open", "2025-11-23", None, 0.001, "rest"),  # 1년 전 같은 날: 제외
    ("rest", "I5", "chinese", "closed", "2020-01-01", "2025-11-23", 0.001, "rest"),  # 제외
    ("general", "K1", "korean", "open", "2026-05-05", None, 0.001, "general"),  # 다른 업종
    # 약 265m
    ("rest", "O1", "chinese", "open", "2026-02-01", None, 0.003, "rest"),
    ("rest", "O2", "chinese", "open", "2026-04-01", None, 0.003, "rest"),
    ("rest", "O3", "chinese", "closed", "2019-01-01", "2026-02-01", 0.003, "rest"),
    ("rest", "O4", "chinese", "closed", "2019-01-01", "2026-03-01", 0.003, "rest"),
    ("rest", "O5", "chinese", "closed", "2019-01-01", "2026-10-01", 0.003, "rest"),
    ("rest", "O6", "chinese", "closed", "2019-01-01", "2026-11-23", 0.003, "rest"),
    # 약 615m: 반경 500m 밖
    ("rest", "Z1", "chinese", "open", "2026-06-01", None, 0.007, "rest"),
    # 제과점은 성공한 수집이 없다
    ("bakery", "B1", "bakery", "open", "2026-06-01", None, 0.001, "bakery"),
]


# A05 폐업 매장용 자리. 사직동 안이며 A05 중심(청운효자동)에서 1.1km 넘게 떨어져 있어
# 반경 1km까지의 다른 시험에 섞이지 않는다. 경도 0.0001도는 약 9m다.
CLOSED_CENTER = (37.585, 126.9785)
# 중식(휴게음식점, 기준일 11-23)의 최근 1년은 2025-11-24 ~ 2026-11-23이다.
# 한식(일반음식점, 기준일 11-05)의 최근 1년은 2025-11-06 ~ 2026-11-05이다.
# (원천, 관리번호, 상호, 업종, 상태, 폐업일, 경도 차이, 좌표 있음, 수집)
CLOSED_STORES = [
    ("rest", "C1", "폐업1", "chinese", "closed", "2026-02-01", -0.0004, True, "rest"),
    ("rest", "C2", "폐업2", "chinese", "closed", "2026-03-01", -0.0003, True, "rest"),
    ("rest", "C3", "폐업3", "chinese", "closed", "2026-06-01", -0.0002, True, "rest"),
    ("rest", "C4", "폐업4", "chinese", "closed", "2026-10-01", -0.0001, True, "rest"),
    ("rest", "C5", "폐업5 기준일", "chinese", "closed", "2026-11-23", 0.0001, True, "rest"),
    ("rest", "C6", "폐업6 1년 시작", "chinese", "closed", "2025-11-24", 0.0002, True, "rest"),
    # 아래는 모두 빠져야 한다: 1년 전 같은 날, 기준일 뒤, 폐업일 없음, 좌표 없음, 미분류
    ("rest", "N1", "1년 전", "chinese", "closed", "2025-11-23", 0.0003, True, "rest"),
    ("rest", "N2", "기준일 뒤", "chinese", "closed", "2026-11-24", 0.0003, True, "rest"),
    ("rest", "N3", "폐업일 없음", "chinese", "closed", None, 0.0003, True, "rest"),
    ("rest", "N4", "좌표 없음", "chinese", "closed", "2026-04-01", 0.0003, False, "rest"),
    ("rest", "N5", "미분류", None, "closed", "2026-04-01", 0.0003, True, "rest"),
    # 영업 중. 폐업 매장 앞에 와야 한다.
    ("rest", "P1", "영업1", "chinese", "open", None, 0.0004, True, "rest"),
    ("rest", "P2", "영업2", "chinese", "open", None, 0.0005, True, "rest"),
    # 한식 폐업은 3건이라 5건 미만이다. 마지막 건은 한식 기준일(11-05) 뒤라 세지 않는다.
    ("general", "G1", "한식 폐업1", "korean", "closed", "2026-01-01", 0.0004, True, "general"),
    ("general", "G2", "한식 폐업2", "korean", "closed", "2026-05-01", 0.0004, True, "general"),
    ("general", "G3", "한식 폐업3", "korean", "closed", "2026-09-01", 0.0004, True, "general"),
    ("general", "G4", "한식 기준일 뒤", "korean", "closed", "2026-11-20", 0.0004, True, "general"),
]


def alembic(url: str, *args: str) -> None:
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "-c", "backend/alembic.ini", *args],
        cwd=REPO_ROOT,
        env={**os.environ, "DATABASE_URL": url},
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.fixture(scope="module")
def database_url():
    server = make_url(normalize_database_url(SERVER_URL))
    name = f"explore_test_{uuid.uuid4().hex[:12]}"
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


# A05 개업 수용 자리. 사직동 안이며 다른 시험과 겹치지 않게 CLOSED_CENTER에서 북쪽으로 떨어뜨렸다.
# 카페(휴게음식점, 기준일 11-23)의 최근 1년은 2025-11-24 ~ 2026-11-23이다.
OPENED_CENTER = (37.588, 126.9785)
# (관리번호, 업종, 상태, 인허가일, 폐업일, 경도 차이, 좌표 있음)
OPENED_STORES = [
    ("rest", "OP1", "cafe", "open", "2026-01-10", None, -0.0004, True),
    ("rest", "OP2", "cafe", "open", "2026-11-23", None, -0.0002, True),  # 기준일 당일: 포함
    ("rest", "OP3", "cafe", "open", "2025-11-24", None, 0.0, True),  # 1년 시작일: 포함
    # 지금은 폐업했어도 개업은 센다. 폐업 1건이라 폐업은 가려진다.
    ("rest", "OP4", "cafe", "closed", "2026-03-01", "2026-06-01", 0.0002, True),
    ("rest", "OP5", "cafe", "open", "2026-05-01", None, 0.0004, True),
    # 반경 150m 밖(약 220m), 같은 동 안
    ("rest", "OP6", "cafe", "open", "2026-08-01", None, -0.0025, True),
    # 아래는 모두 빠져야 한다: 1년 전 같은 날, 기준일 뒤, 인허가일·좌표 없음, 미분류, 다른 업종
    ("rest", "OX1", "cafe", "open", "2025-11-23", None, 0.0, True),
    ("rest", "OX2", "cafe", "open", "2026-11-24", None, 0.0, True),
    ("rest", "OX3", "cafe", "open", None, None, 0.0, True),
    ("rest", "OX4", "cafe", "open", "2026-04-01", None, 0.0, False),
    ("rest", "OX5", None, "open", "2026-04-01", None, 0.0, True),
    ("rest", "OX6", "korean", "open", "2026-04-01", None, 0.0, True),
]


def seed(url: str) -> None:
    engine = create_engine(url)
    with engine.begin() as connection:
        for code, name, gu, (x1, y1, x2, y2), active in REGIONS:
            connection.execute(
                text(
                    "INSERT INTO regions (dong_code, dong_name, gu_name, boundary, "
                    "boundary_version, is_active) VALUES (:code, :name, :gu, "
                    "ST_Multi(ST_MakeEnvelope(:x1, :y1, :x2, :y2, 4326)), '2026-10-01', :active)"
                ),
                {"code": code, "name": name, "gu": gu, "x1": x1, "y1": y1, "x2": x2, "y2": y2}
                | {"active": active},
            )
        for category_id, name, order, active in CATEGORIES:
            connection.execute(
                text(
                    "INSERT INTO categories (id, name, seoul_codes, sort_order, is_active) "
                    "VALUES (:id, :name, ARRAY['TEST'], :order, :active)"
                ),
                {"id": category_id, "name": name, "order": order, "active": active},
            )
        run_ids = {}
        for key, dataset, status, base_date in INGEST_RUNS:
            run_ids[key] = connection.execute(
                text(
                    "INSERT INTO ingest_runs (id, dataset, status, base_date, started_at) "
                    "VALUES (gen_random_uuid(), :dataset, :status, :base_date, now()) "
                    "RETURNING id"
                ),
                {"dataset": dataset, "status": status, "base_date": base_date},
            ).scalar_one()
        for source, source_type, category_id in MAPPINGS:
            connection.execute(
                text(
                    "INSERT INTO category_mappings (source, source_type, category_id, "
                    "mapping_status) VALUES (:source, :type, :category, 'mapped')"
                ),
                {"source": source, "type": source_type, "category": category_id},
            )
        lat, lng = CENTER
        for source, no, name, category, status, licensed, dx, dy, run_key in STORES:
            connection.execute(
                text(
                    "INSERT INTO stores (source, management_no, name, category_id, status, "
                    "licensed_on, location, ingest_run_id) VALUES (:source, :no, :name, "
                    ":category, :status, :licensed, CASE WHEN :has_location THEN "
                    "ST_SetSRID(ST_MakePoint(:lng, :lat), 4326) END, :run)"
                ),
                {
                    "source": source,
                    "no": no,
                    "name": name,
                    "category": category,
                    "status": status,
                    "licensed": licensed,
                    "has_location": dx is not None,
                    "lng": lng + (dx or 0),
                    "lat": lat + (dy or 0),
                    "run": run_ids[run_key],
                },
            )
        far_lat, far_lng = FAR
        for source, no, category, status, licensed, closed, dx, run_key in FAR_STORES:
            connection.execute(
                text(
                    "INSERT INTO stores (source, management_no, category_id, status, "
                    "licensed_on, closed_on, location, ingest_run_id) VALUES (:source, :no, "
                    ":category, :status, :licensed, :closed, "
                    "ST_SetSRID(ST_MakePoint(:lng, :lat), 4326), :run)"
                ),
                {
                    "source": source,
                    "no": no,
                    "category": category,
                    "status": status,
                    "licensed": licensed,
                    "closed": closed,
                    "lng": far_lng + dx,
                    "lat": far_lat,
                    "run": run_ids[run_key],
                },
            )
        closed_lat, closed_lng = CLOSED_CENTER
        for source, no, name, category, status, closed, dx, located, run_key in CLOSED_STORES:
            connection.execute(
                text(
                    "INSERT INTO stores (source, management_no, name, category_id, status, "
                    "licensed_on, closed_on, location, ingest_run_id) VALUES (:source, :no, "
                    ":name, :category, :status, '2019-01-01', :closed, CASE WHEN :located THEN "
                    "ST_SetSRID(ST_MakePoint(:lng, :lat), 4326) END, :run)"
                ),
                {
                    "source": source,
                    "no": no,
                    "name": name,
                    "category": category,
                    "status": status,
                    "closed": closed,
                    "located": located,
                    "lng": closed_lng + dx,
                    "lat": closed_lat,
                    "run": run_ids[run_key],
                },
            )
        opened_lat, opened_lng = OPENED_CENTER
        for source, no, category, status, licensed, closed, dx, located in OPENED_STORES:
            connection.execute(
                text(
                    "INSERT INTO stores (source, management_no, category_id, status, "
                    "licensed_on, closed_on, location, ingest_run_id) VALUES (:source, :no, "
                    ":category, :status, :licensed, :closed, CASE WHEN :located THEN "
                    "ST_SetSRID(ST_MakePoint(:lng, :lat), 4326) END, :run)"
                ),
                {
                    "source": source,
                    "no": no,
                    "category": category,
                    "status": status,
                    "licensed": licensed,
                    "closed": closed,
                    "located": located,
                    "lng": opened_lng + dx,
                    "lat": opened_lat,
                    "run": run_ids["rest"],
                },
            )
        seed_area(connection)
    engine.dispose()


# --- A07 행정동 지표 자료 ---

# 마지막 성공 분기: 점포·매출 20254, 유동인구 20262. 실패한 수집(20263)은 보지 않는다.
AREA_RUNS = [
    ("region_store_stats", "succeeded", "20254"),
    ("region_store_stats", "succeeded", "20253"),
    ("region_sales", "succeeded", "20254"),
    ("region_population", "succeeded", "20262"),
    ("region_population", "failed", "20263"),
]
STAT_REGIONS = ["11110515", "11110531", "11110532", "11110540", "11110599"]
# (원천 동, 현재 동, 시작, 종료, 관계)
CODE_MAPPINGS = [
    ("11110515", "11110515", "20191", None, "same"),
    # 끝난 매핑은 쓰지 않는다.
    ("11110599", "11110515", "20191", "20244", "same"),
    ("11110531", "11110530", "20191", None, "merged"),
    ("11110532", "11110530", "20191", None, "merged"),
    ("11110540", "11110540", "20191", None, "split"),
    ("11110540", "11110550", "20191", None, "split"),
]
# (분기, 원천 동, 업종, 유사 업종, 일반, 프랜차이즈, 개업, 폐업, 개업률, 폐업률)
AREA_STORE_STATS = [
    ("20254", "11110515", "korean", 10, 8, 2, 1, 2, 0.1, 0.2),
    # 공통 분기가 아닌 분기의 값은 쓰지 않는다.
    ("20253", "11110515", "korean", 99, 90, 9, 9, 9, 0.9, 0.9),
    ("20254", "11110599", "korean", 50, 50, 0, 5, 5, 0.1, 0.1),
    ("20254", "11110531", "korean", 4, 3, 1, 1, 0, 0.25, 0.0),
    ("20254", "11110532", "korean", 6, 4, 2, 2, 1, 0.33, 0.17),
    ("20254", "11110540", "korean", 20, 15, 5, 2, 2, 0.1, 0.1),
    # 여러 업종 합산 시험용. 한식과 같은 동의 중식.
    ("20254", "11110515", "chinese", 5, 4, 1, 2, 1, 0.4, 0.2),
]
# (분기, 원천 동, 업종, 분기 매출 원천 금액)
AREA_SALES = [
    ("20254", "11110515", "korean", 30_000_000),
    ("20254", "11110531", "korean", 1_200_000),
    ("20254", "11110515", "chinese", 3_000_000),
]
TIME = {"00_06": 300, "06_11": 600, "11_14": 900, "14_17": 600, "17_21": 450, "21_24": 150}
AGE = {"10": 300, "20": 600, "30": 900, "40": 600, "50": 300, "60_plus": 300}
# (분기, 원천 동, 총 유동인구)
AREA_POPULATION = [
    ("20254", "11110515", 3000),
    ("20262", "11110515", 6000),
    ("20254", "11110531", 300),
]


def seed_area(connection) -> None:
    run_ids = {}
    for dataset, status, quarter in AREA_RUNS:
        run_ids.setdefault(
            dataset,
            connection.execute(
                text(
                    "INSERT INTO ingest_runs (id, dataset, status, base_quarter, started_at) "
                    "VALUES (gen_random_uuid(), :dataset, :status, :quarter, now()) RETURNING id"
                ),
                {"dataset": dataset, "status": status, "quarter": quarter},
            ).scalar_one(),
        )
    for code in STAT_REGIONS:
        connection.execute(
            text("INSERT INTO stat_regions (source_code, name) VALUES (:code, :name)"),
            {"code": code, "name": f"원천{code[-3:]}"},
        )
    for source, dong, start, end, relation in CODE_MAPPINGS:
        connection.execute(
            text(
                "INSERT INTO region_code_mappings (source_code, dong_code, valid_from, valid_to, "
                "relation) VALUES (:source, :dong, :start, :end, :relation)"
            ),
            {"source": source, "dong": dong, "start": start, "end": end, "relation": relation},
        )
    for (
        quarter,
        code,
        category,
        similar,
        store,
        franchise,
        opened,
        closed,
        o,
        c,
    ) in AREA_STORE_STATS:
        connection.execute(
            text(
                "INSERT INTO region_store_stats (quarter, source_code, category_id, "
                "similar_store_count, store_count, franchise_count, opened_count, closed_count, "
                "open_rate, close_rate, ingest_run_id) VALUES (:quarter, :code, :category, "
                ":similar, :store, :franchise, :opened, :closed, :o, :c, :run)"
            ),
            {
                "quarter": quarter,
                "code": code,
                "category": category,
                "similar": similar,
                "store": store,
                "franchise": franchise,
                "opened": opened,
                "closed": closed,
                "o": o,
                "c": c,
                "run": run_ids["region_store_stats"],
            },
        )
    for quarter, code, category, amount in AREA_SALES:
        connection.execute(
            text(
                "INSERT INTO region_sales (quarter, source_code, category_id, raw_sales_amount, "
                "raw_sales_count, by_time, by_day, ingest_run_id) VALUES (:quarter, :code, "
                ":category, :amount, 1, '{}'::jsonb, '{}'::jsonb, :run)"
            ),
            {
                "quarter": quarter,
                "code": code,
                "category": category,
                "amount": amount,
                "run": run_ids["region_sales"],
            },
        )
    for quarter, code, total in AREA_POPULATION:
        scale = total // 3000 if total >= 3000 else None
        connection.execute(
            text(
                "INSERT INTO region_population (quarter, source_code, total, by_age, by_gender, "
                "by_time, by_day, ingest_run_id) VALUES (:quarter, :code, :total, "
                "CAST(:age AS jsonb), '{}'::jsonb, CAST(:time AS jsonb), '{}'::jsonb, :run)"
            ),
            {
                "quarter": quarter,
                "code": code,
                "total": total,
                # 3000 단위 동만 시간대·연령 값을 넣는다. 나머지는 값이 비어 있다.
                "age": json.dumps({k: v * scale for k, v in AGE.items()} if scale else {}),
                "time": json.dumps({k: v * scale for k, v in TIME.items()} if scale else {}),
                "run": run_ids["region_population"],
            },
        )


def run(url: str, call):
    """서비스 함수를 실제 AsyncSession으로 한 번 실행한다."""

    async def main():
        engine = create_async_engine(url)
        try:
            async with create_session_factory(engine)() as db:
                return await call(db)
        finally:
            await engine.dispose()

    return asyncio.run(main())


def test_categories_are_active_and_ordered(database_url):
    result = run(database_url, service.list_categories)

    assert [item.id for item in result.items] == ["korean", "chinese", "bakery", "cafe"]
    assert result.items[0].name == "한식"


@pytest.mark.parametrize(
    ("lat", "lng", "expected"),
    [
        (37.585, 126.965, ("11110515", "청운효자동", "종로구")),
        (37.585, 126.975, ("11110530", "사직동", "종로구")),
    ],
)
def test_resolves_point_inside_seoul(database_url, lat, lng, expected):
    result = run(database_url, lambda db: service.resolve_region(db, lat, lng))

    assert result.supported is True
    assert (result.dong_code, result.dong_name, result.gu_name) == expected


@pytest.mark.parametrize(
    ("lat", "lng"),
    [
        # 경기도 쪽, 바다, 남반구
        (37.70, 127.20),
        (37.30, 125.50),
        (-33.86, 151.21),
        # 없어진 동(is_active false)의 경계 안
        (37.575, 126.97),
    ],
)
def test_point_outside_seoul_is_not_supported(database_url, lat, lng):
    result = run(database_url, lambda db: service.resolve_region(db, lat, lng))

    assert result.model_dump() == {
        "dong_code": None,
        "dong_name": None,
        "gu_name": None,
        "supported": False,
    }


def test_point_on_shared_border_always_picks_smaller_code(database_url):
    # 경도 126.97은 두 동의 경계선이다. 여러 번 불러도 같은 동이어야 한다.
    results = {
        run(database_url, lambda db: service.resolve_region(db, 37.585, 126.97)).dong_code
        for _ in range(3)
    }

    assert results == {"11110515"}


def test_find_region_returns_none_outside_seoul(database_url):
    assert run(database_url, lambda db: service.find_region(db, 37.70, 127.20)) is None


def test_database_error_is_503_without_details():
    # 닿지 않는 주소. 접속 정보가 오류 문장에 섞이지 않아야 한다.
    url = "postgresql://user:secret-password@127.0.0.1:1/none"
    with pytest.raises(AppError) as raised:
        run(url, service.list_categories)

    assert raised.value.status == 503
    assert raised.value.code == "service_unavailable"
    assert "secret-password" not in raised.value.detail
    assert raised.value.__cause__ is None


# --- A05 주변 매장 ---


def stores(url, radius=500, categories=None, limit=1000, center=CENTER, dong_code=None):
    lat, lng = center
    return run(
        url,
        lambda db: service.list_stores(db, lat, lng, radius, categories, limit, dong_code),
    )


def test_stores_are_open_mapped_located_and_nearest_first(database_url):
    result = stores(database_url)

    # 폐업·기타·미분류·좌표 없음·반경 밖은 빠진다. 같은 자리는 ID 순이다.
    assert [item.id for item in result.items] == [
        "general:A",
        "general:B",
        "general:D",
        "general:E",
        "rest:C",
    ]
    distances = [item.distance_m for item in result.items]
    assert distances == sorted(distances)
    assert 40 <= distances[0] <= 50
    assert (result.total, result.returned, result.truncated) == (5, 5, False)


def test_store_item_fields(database_url):
    items = {item.id: item for item in stores(database_url).items}

    assert items["general:A"].name == "가까운 한식"
    assert items["general:A"].category_id == "korean"
    assert items["general:A"].licensed_year == 2023
    assert items["general:A"].lat == pytest.approx(CENTER[0])
    assert items["general:A"].lng == pytest.approx(CENTER[1] + 0.0005)
    # 원천 값이 없으면 null이다.
    assert items["general:D"].name is None
    assert items["general:E"].licensed_year is None


def test_larger_radius_includes_farther_store(database_url):
    result = stores(database_url, radius=1000)

    assert result.items[-1].id == "general:F"
    assert result.total == 6


def test_limit_keeps_counts_before_truncation(database_url):
    result = stores(database_url, limit=2)

    assert [item.id for item in result.items] == ["general:A", "general:B"]
    assert (result.total, result.returned, result.truncated) == (5, 2, True)
    counts = {c.category_id: c.count for c in result.category_counts}
    assert counts == {"korean": 1, "chinese": 0, "bakery": 0, "cafe": 4}


def test_category_counts_follow_requested_order_including_zero(database_url):
    result = stores(database_url, categories=["cafe", "chinese", "cafe"])

    assert [(c.category_id, c.count) for c in result.category_counts] == [
        ("cafe", 4),
        ("chinese", 0),
    ]
    assert {item.category_id for item in result.items} == {"cafe"}


def test_empty_result_is_200_with_empty_items(database_url):
    result = stores(database_url, radius=150, categories=["chinese"])

    assert result.items == []
    assert (result.total, result.returned, result.truncated) == (0, 0, False)
    assert [(c.category_id, c.count) for c in result.category_counts] == [("chinese", 0)]


@pytest.mark.parametrize(
    ("categories", "expected"),
    [
        # 일반음식점만 → 11-05
        (["korean"], "2026-11-05"),
        # 휴게음식점만 → 마지막 성공 11-23(이전 11-01이 아님)
        (["chinese"], "2026-11-23"),
        # 일반·휴게 → 가장 이른 11-05
        (["cafe"], "2026-11-05"),
        # 제과점은 성공한 수집이 없다 → null
        (["bakery"], None),
        # 전체 → 성공한 원천 중 가장 이른 11-05
        (None, "2026-11-05"),
    ],
)
def test_base_date_is_earliest_successful_source(database_url, categories, expected):
    result = stores(database_url, categories=categories)

    assert (result.base_date.isoformat() if result.base_date else None) == expected


def test_center_outside_seoul_is_400(database_url):
    with pytest.raises(AppError) as raised:
        stores(database_url, center=(37.70, 127.20))

    assert (raised.value.status, raised.value.code) == (400, "out_of_service_area")


@pytest.mark.parametrize("categories", [["unknown"], ["cafe", "unknown"], ["retired"]])
def test_unknown_or_inactive_category_is_422(database_url, categories):
    with pytest.raises(AppError) as raised:
        stores(database_url, categories=categories)

    assert (raised.value.status, raised.value.code) == (422, "validation_error")


# --- A05 최근 1년 폐업 매장과 행정동 조회 (SCRUM-299) ---

SAJIK = "11110530"
CLOSED_IN_WINDOW = ["rest:C1", "rest:C2", "rest:C3", "rest:C4", "rest:C5", "rest:C6"]


def test_default_query_has_only_open_items_and_masked_zero_closed(database_url):
    result = stores(database_url)

    assert {item.status for item in result.items} == {"open"}
    assert {item.closed_on for item in result.items} == {None}
    # 중심 근처에는 폐업일이 최근 1년 안인 매장이 없다.
    assert result.closed_1y.model_dump() == {
        "status": "masked",
        "count": None,
        "display": "5건 미만",
    }


def test_closed_stores_follow_open_stores_when_five_or_more(database_url):
    result = stores(database_url, categories=["chinese"], center=CLOSED_CENTER, radius=150)

    # 영업 중이 먼저 오고, 폐업은 가까운 순이다. 1년 전 같은 날·기준일 뒤·폐업일 없음·좌표 없음·
    # 미분류는 세지도 주지도 않는다. 기준일 당일(C5)과 1년 시작일(C6)은 포함한다.
    assert [item.id for item in result.items[:2]] == ["rest:P1", "rest:P2"]
    assert [item.status for item in result.items] == ["open"] * 2 + ["closed"] * 6
    assert result.closed_1y.model_dump() == {"status": "exact", "count": 6, "display": "6"}
    closed = [item for item in result.items if item.status == "closed"]
    assert {item.id for item in closed} == set(CLOSED_IN_WINDOW)
    assert {item.closed_on.isoformat() for item in closed} == {
        "2026-02-01",
        "2026-03-01",
        "2026-06-01",
        "2026-10-01",
        "2026-11-23",
        "2025-11-24",
    }
    distances = [item.distance_m for item in closed]
    assert distances == sorted(distances)
    # 개수와 제한은 영업 중 매장만 본다.
    assert (result.total, result.returned, result.truncated) == (2, 2, False)


def test_fewer_than_five_closed_are_masked_and_not_listed(database_url):
    result = stores(database_url, categories=["korean"], center=CLOSED_CENTER, radius=150)

    assert result.closed_1y.model_dump() == {
        "status": "masked",
        "count": None,
        "display": "5건 미만",
    }
    assert [item.status for item in result.items] == []
    assert result.total == 0


def test_closed_count_is_unavailable_without_base_date(database_url):
    result = stores(database_url, categories=["bakery"], center=CLOSED_CENTER, radius=150)

    assert result.base_date is None
    assert result.closed_1y.model_dump() == {
        "status": "unavailable",
        "count": None,
        "display": "자료 없음",
    }
    assert result.items == []


def test_limit_applies_to_open_stores_only(database_url):
    result = stores(database_url, categories=["chinese"], center=CLOSED_CENTER, radius=150, limit=1)

    assert [item.status for item in result.items] == ["open"] + ["closed"] * 6
    assert (result.total, result.returned, result.truncated) == (2, 1, True)
    assert result.closed_1y.count == 6


def test_closed_items_are_capped_but_count_is_not(database_url, monkeypatch):
    monkeypatch.setattr(service, "MAX_CLOSED_ITEMS", 2)

    # 중심(청운효자동)에서 가까운 순이라 서쪽 C1, C2가 먼저다.
    result = stores(database_url, categories=["chinese"], dong_code=SAJIK)

    assert [item.id for item in result.items if item.status == "closed"] == [
        "rest:C1",
        "rest:C2",
    ]
    assert result.closed_1y.count == 6


def test_dong_code_uses_boundary_instead_of_radius(database_url):
    # 중심은 청운효자동이지만 사직동 경계 안을 조회한다. 반경 150m로는 닿지 않는 거리다.
    result = stores(database_url, radius=150, categories=["chinese"], dong_code=SAJIK)

    assert [item.id for item in result.items if item.status == "open"] == ["rest:P1", "rest:P2"]
    assert {item.id for item in result.items if item.status == "closed"} == set(CLOSED_IN_WINDOW)
    assert (result.total, result.closed_1y.count) == (2, 6)


def test_dong_code_ignores_radius(database_url):
    small = stores(database_url, radius=150, categories=["chinese"], dong_code=SAJIK)
    large = stores(database_url, radius=1000, categories=["chinese"], dong_code=SAJIK)

    assert [item.id for item in small.items] == [item.id for item in large.items]


def test_dong_code_counts_only_inside_boundary(database_url):
    # 청운효자동 경계 안에는 중식 매장이 없다. 반경 1km 안에 사직동 매장이 있어도 세지 않는다.
    result = stores(database_url, radius=1000, categories=["chinese"], dong_code="11110515")

    assert result.items == []
    assert result.total == 0
    assert result.closed_1y.status == "masked"


def test_dong_code_masks_small_closed_counts(database_url):
    result = stores(database_url, categories=["korean"], dong_code=SAJIK)

    assert result.closed_1y.status == "masked"
    # 영업 중 매장은 그대로 오고 폐업 매장만 숨긴다.
    assert {item.status for item in result.items} == {"open"}


def test_opened_count_is_scoped_to_the_dong_boundary(database_url):
    result = stores(database_url, categories=["cafe"], center=OPENED_CENTER, dong_code=SAJIK)

    # OP1~OP6. 개업은 인허가일이 기준이며 지금 폐업한 OP4도 센다. 경계 두 끝(1년 시작일·기준일)을
    # 포함하고, 1년 전 같은 날·기준일 뒤·인허가일 없음·좌표 없음·미분류·다른 업종은 세지 않는다.
    assert result.opened_1y.model_dump() == {"status": "exact", "count": 6, "display": "6"}
    # 폐업은 OP4 한 건뿐이라 가려진다.
    assert result.closed_1y.status == "masked"
    # 영업 중 매장 수는 개업 수와 따로 센다(OP1·2·3·5·6과 개업일이 범위 밖인 OX1~3).
    assert result.total == 8


def test_opened_count_in_radius_mode_differs_from_the_dong_value(database_url):
    # 150m 안에는 OP1~OP5(5건)만 있고, 220m 떨어진 OP6은 같은 동이어도 반경 밖이다.
    radius_result = stores(database_url, radius=150, categories=["cafe"], center=OPENED_CENTER)
    dong_result = stores(
        database_url, radius=150, categories=["cafe"], center=OPENED_CENTER, dong_code=SAJIK
    )

    assert radius_result.opened_1y.model_dump() == {"status": "exact", "count": 5, "display": "5"}
    assert dong_result.opened_1y.count == 6


def test_dong_code_opened_count_ignores_stores_in_other_dongs(database_url):
    # 청운효자동 경계 안에는 카페 개업이 없다. 반경 1km 안 사직동 카페는 세지 않는다.
    result = stores(database_url, radius=1000, categories=["cafe"], dong_code="11110515")

    assert result.opened_1y.status == "masked"


def test_fewer_than_five_opened_are_masked(database_url):
    result = stores(database_url, categories=["korean"], center=OPENED_CENTER, dong_code=SAJIK)

    # OX6 한 건뿐이다. 정확한 값 1이 응답 어디에도 들어가지 않는다.
    assert result.opened_1y.model_dump() == {
        "status": "masked",
        "count": None,
        "display": "5건 미만",
    }


def test_opened_count_is_unavailable_without_base_date(database_url):
    result = stores(database_url, categories=["bakery"], center=CLOSED_CENTER, dong_code=SAJIK)

    assert result.base_date is None
    assert result.opened_1y.model_dump() == {
        "status": "unavailable",
        "count": None,
        "display": "자료 없음",
    }


@pytest.mark.parametrize("dong_code", ["11119999", "11110999"])
def test_unknown_or_inactive_dong_code_is_404(database_url, dong_code):
    with pytest.raises(AppError) as raised:
        stores(database_url, dong_code=dong_code)

    assert (raised.value.status, raised.value.code) == (404, "not_found")


def test_dong_code_with_center_outside_seoul_is_400(database_url):
    with pytest.raises(AppError) as raised:
        stores(database_url, center=(37.70, 127.20), dong_code=SAJIK)

    assert (raised.value.status, raised.value.code) == (400, "out_of_service_area")


# --- A07 반경 지표 ---


def as_list(category):
    return [category] if isinstance(category, str) else category


def radius(url, radius_m, category="chinese"):
    lat, lng = FAR
    return run(url, lambda db: service.radius_stats(db, lat, lng, radius_m, as_list(category)))


def test_small_counts_are_masked_without_exact_value(database_url):
    # 150m: 영업 중 I1·I2·I4, 개업 I1·I2·I3(3건), 폐업 I3(1건)
    result = radius(database_url, 150)

    assert result.same_category_count == 3
    assert result.opened_1y.model_dump() == {
        "status": "masked",
        "count": None,
        "display": "5건 미만",
    }
    assert result.closed_1y.model_dump() == {
        "status": "masked",
        "count": None,
        "display": "5건 미만",
    }
    # 응답 어디에도 정확한 개업·폐업 수(3, 1)가 들어가지 않는다.
    dumped = result.model_dump(mode="json")
    assert dumped["opened_1y"]["count"] is None and dumped["closed_1y"]["count"] is None
    assert "3" not in dumped["opened_1y"]["display"]


def test_counts_of_five_or_more_are_exact(database_url):
    # 300m: 영업 중 I1·I2·I4·O1·O2, 개업 I1·I2·I3·O1·O2, 폐업 I3·O3·O4·O5·O6
    result = radius(database_url, 300)

    assert result.radius_m == 300
    assert result.same_category_count == 5
    assert result.opened_1y.model_dump() == {"status": "exact", "count": 5, "display": "5"}
    assert result.closed_1y.model_dump() == {"status": "exact", "count": 5, "display": "5"}
    assert result.base_date.isoformat() == "2026-11-23"


def test_radius_excludes_other_categories_and_far_stores(database_url):
    # 1km로 넓히면 615m의 Z1만 더해진다. 다른 업종 K1은 세지 않는다.
    assert radius(database_url, 1000).same_category_count == 6
    assert radius(database_url, 150, category="korean").same_category_count == 1


def test_counts_are_unavailable_without_base_date(database_url):
    result = radius(database_url, 150, category="bakery")

    assert result.base_date is None
    assert result.same_category_count == 1
    for value in (result.opened_1y, result.closed_1y):
        assert value.model_dump() == {
            "status": "unavailable",
            "count": None,
            "display": "자료 없음",
        }


def test_unknown_category_is_422(database_url):
    with pytest.raises(AppError) as raised:
        radius(database_url, 150, category="unknown")

    assert (raised.value.status, raised.value.code) == (422, "validation_error")


# --- A07 행정동 지표 ---


def dong(url, dong_code, category="korean", suspended=False):
    return run(
        url,
        lambda db: service.dong_stats(
            db, dong_code, as_list(category), population_suspended=suspended
        ),
    )


def test_same_dong_uses_latest_common_quarter(database_url):
    stats = dong(database_url, "11110515")

    # 유동인구는 20262까지 있지만 세 자료가 모두 있는 20254를 쓴다. 끝난 매핑(11110599)은 뺀다.
    assert stats.model_dump(mode="json") == {
        "source_regions": [{"code": "11110515", "name": "원천515"}],
        "relation": "same",
        "quarter": "20254",
        "population_quarter": "20254",
        "population_reference_only": False,
        "floating_population": 1000,
        "population_by_time": {k: v // 3 for k, v in TIME.items()},
        "population_by_age": {k: v // 3 for k, v in AGE.items()},
        "population_per_store": 100,
        "avg_sales_per_store": 1_000_000,
        "sales_unit_verified": True,
        "open_rate": 0.1,
        "close_rate": 0.2,
        "franchise_ratio": 0.2,
    }
    assert service.missing_dong_fields(stats) == []


def test_suspended_population_uses_last_population_quarter(database_url):
    stats = dong(database_url, "11110515", suspended=True)

    assert (stats.quarter, stats.population_quarter) == ("20254", "20262")
    assert stats.population_reference_only is True
    assert stats.floating_population == 2000
    # 두 분기가 다르면 점포당 유동인구는 주지 않는다.
    assert stats.population_per_store is None
    assert stats.avg_sales_per_store == 1_000_000


def test_merged_dong_adds_sources_and_recomputes_rates(database_url):
    stats = dong(database_url, "11110530")

    assert stats.relation == "merged"
    assert [region.code for region in stats.source_regions] == ["11110531", "11110532"]
    assert (stats.open_rate, stats.close_rate, stats.franchise_ratio) == (0.3, 0.1, 0.3)
    # 매출·유동인구는 한 원천 동에만 있다. 분모는 합친 유사 업종 점포 10곳이다.
    assert stats.avg_sales_per_store == 40_000
    assert (stats.floating_population, stats.population_per_store) == (100, 10)
    assert stats.population_by_time is None


@pytest.mark.parametrize("dong_code", ["11110540", "11110550"])
def test_split_dongs_show_undivided_source_value(database_url, dong_code):
    stats = dong(database_url, dong_code)

    assert stats.relation == "split"
    assert [region.code for region in stats.source_regions] == ["11110540"]
    assert stats.open_rate == 0.1
    # 매출·유동인구 자료가 없으면 0이 아니라 null이고 missing에 들어간다.
    assert service.missing_dong_fields(stats) == [
        "floating_population",
        "population_by_time",
        "population_by_age",
        "population_per_store",
        "avg_sales_per_store",
    ]


@pytest.mark.parametrize(
    ("dong_code", "category"),
    [
        # 매핑은 있지만 이 업종의 점포·매출도, 이 동의 유동인구도 없다
        ("11110540", "cafe"),
        # 매핑이 없다
        ("11110999", "korean"),
    ],
)
def test_dong_without_any_data_is_null(database_url, dong_code, category):
    assert dong(database_url, dong_code, category) is None


def test_population_is_shown_without_category_data(database_url):
    # 유동인구는 업종과 관계없는 동 단위 값이라, 업종 자료가 없어도 보여 준다.
    stats = dong(database_url, "11110515", category="cafe")

    assert stats.floating_population == 1000
    assert service.missing_dong_fields(stats) == [
        "population_per_store",
        "avg_sales_per_store",
        "open_rate",
        "close_rate",
        "franchise_ratio",
    ]


def summary(url, logged_in, category="korean", center=CENTER):
    lat, lng = center
    return run(
        url,
        lambda db: service.get_area_summary(
            db, lat, lng, 500, as_list(category), logged_in=logged_in, population_suspended=False
        ),
    )


def test_summary_keeps_radius_and_dong_values_apart(database_url):
    result = summary(database_url, logged_in=True)

    assert result.region.model_dump() == {
        "dong_code": "11110515",
        "dong_name": "청운효자동",
        "gu_name": "종로구",
    }
    assert result.radius_stats == radius_of(database_url)
    assert result.dong_stats == dong(database_url, "11110515")
    assert (result.missing, result.locked) == ([], [])


def radius_of(url, categories=("korean",)):
    lat, lng = CENTER
    return run(url, lambda db: service.radius_stats(db, lat, lng, 500, list(categories)))


def test_summary_without_login_locks_dong_values(database_url):
    result = summary(database_url, logged_in=False)

    assert result.dong_stats is None
    assert (result.missing, result.locked) == ([], ["dong_stats"])
    assert result.radius_stats.same_category_count == 1


def test_summary_without_dong_data_marks_missing(database_url):
    # 나뉜동1 안. 이 동에는 카페 점포·매출과 유동인구가 모두 없다.
    result = summary(database_url, logged_in=True, category="cafe", center=(37.605, 126.985))

    assert result.dong_stats is None
    assert (result.missing, result.locked) == (["dong_stats"], [])


def test_summary_outside_seoul_is_400(database_url):
    with pytest.raises(AppError) as raised:
        summary(database_url, logged_in=True, center=(37.70, 127.20))

    assert (raised.value.status, raised.value.code) == (400, "out_of_service_area")


# --- A07 여러 업종 합산 (SCRUM-304) ---


def test_radius_single_category_list_matches_previous_values(database_url):
    # 업종 1개를 리스트로 보내도 값이 같고, 중복은 한 번만 센다.
    assert radius(database_url, 500, ["chinese", "chinese"]) == radius(database_url, 500, "chinese")


def test_radius_sums_selected_categories(database_url):
    # 중식(휴게, 기준일 11-23)과 한식(일반, 11-05)을 같이 고르면 기준일은 더 이른 11-05이고
    # 최근 1년은 2025-11-06 ~ 2026-11-05이다.
    # 영업 중 I1·I2·I4·O1·O2(중식)와 K1(한식) 6곳, 개업 I1·I3·I4·O1·O2·K1 6건(I2는 기준일 뒤),
    # 폐업 I3·I5·O3·O4·O5 5건(O6은 기준일 뒤)이다.
    stats = radius(database_url, 500, ["chinese", "korean"])

    assert stats.base_date.isoformat() == "2026-11-05"
    assert stats.same_category_count == 6
    assert stats.opened_1y.model_dump() == {"status": "exact", "count": 6, "display": "6"}
    assert stats.closed_1y.model_dump() == {"status": "exact", "count": 5, "display": "5"}


def test_radius_masks_the_sum_not_each_category(database_url):
    # 150m 중식+한식: 개업 I1·I3·I4·K1 4건, 폐업 I3·I5 2건. 각각 5건 미만이다.
    stats = radius(database_url, 150, ["chinese", "korean"])

    assert stats.same_category_count == 4
    assert stats.opened_1y.status == "masked"
    assert stats.closed_1y.status == "masked"
    # 반경을 500m로 넓혀 합계가 5건에 닿으면 정확한 값이다(위 시험). 한식만으로는 가려진다.
    assert radius(database_url, 500, "korean").opened_1y.status == "masked"


def test_radius_base_date_ignores_sources_without_a_successful_run(database_url):
    # 제과점은 성공한 수집이 없다. 중식과 같이 고르면 성공한 원천(휴게음식점)의 기준일을 쓴다.
    stats = radius(database_url, 500, ["chinese", "bakery"])

    assert stats.base_date.isoformat() == "2026-11-23"


@pytest.mark.parametrize("categories", [[], ["unknown"], ["korean", "unknown"], ["retired"]])
def test_summary_empty_or_unknown_categories_are_422(database_url, categories):
    with pytest.raises(AppError) as raised:
        summary(database_url, logged_in=False, category=categories)

    assert (raised.value.status, raised.value.code) == (422, "validation_error")


def test_dong_stats_sum_selected_categories(database_url):
    # 한식(유사 10, 프랜차이즈 2, 개업 1, 폐업 2)과 중식(5, 1, 2, 1)을 더하고 비율은 다시 계산한다.
    stats = dong(database_url, "11110515", ["korean", "chinese"])

    assert stats.open_rate == pytest.approx(3 / 15)
    assert stats.close_rate == pytest.approx(3 / 15)
    assert stats.franchise_ratio == pytest.approx(3 / 15)
    # 분기 매출 3,300만 원 ÷ (유사 점포 15 × 3개월)
    assert stats.avg_sales_per_store == 733_333


def test_dong_stats_single_category_list_matches_previous_values(database_url):
    assert dong(database_url, "11110515", ["korean"]) == dong(database_url, "11110515")
    assert dong(database_url, "11110515", ["korean", "korean"]) == dong(database_url, "11110515")


def test_summary_with_multiple_categories_sums_both_units(database_url):
    categories = ["korean", "chinese"]
    result = summary(database_url, logged_in=True, category=categories)

    assert result.radius_stats == radius_of(database_url, categories)
    assert result.dong_stats == dong(database_url, "11110515", categories)
    assert result.dong_stats != dong(database_url, "11110515")


# --- A38 행정동 경계 ---

# 다른 시험의 행정동 판정과 섞이지 않게 서울 밖 좌표(경도 127.5, 위도 36)에 만들고 시험마다 지운다.
BOUNDARY_CODES = ("11999001", "11999002", "11999003")


def circle_wkt(center_lng, center_lat, radius, points=360) -> str:
    ring = [
        (
            round(center_lng + radius * math.cos(2 * math.pi * k / points), 8),
            round(center_lat + radius * math.sin(2 * math.pi * k / points), 8),
        )
        for k in range(points)
    ]
    ring.append(ring[0])
    return "POLYGON((" + ",".join(f"{x} {y}" for x, y in ring) + "))"


@pytest.fixture
def add_region(database_url):
    engine = create_engine(database_url)

    def add(code, wkt, version="2026-10-01", name="시험동", gu="시험구", active=True):
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO regions (dong_code, dong_name, gu_name, boundary, "
                    "boundary_version, is_active) VALUES (:code, :name, :gu, "
                    "ST_Multi(ST_GeomFromText(:wkt, 4326)), :version, :active)"
                ),
                {
                    "code": code,
                    "name": name,
                    "gu": gu,
                    "wkt": wkt,
                    "version": version,
                    "active": active,
                },
            )

    yield add
    with engine.begin() as connection:
        connection.execute(
            text("DELETE FROM regions WHERE dong_code = ANY(:codes)"),
            {"codes": list(BOUNDARY_CODES)},
        )
    engine.dispose()


def boundary_of(url, code):
    return run(url, lambda db: service.get_region_boundary(db, code))


def ring_area(ring) -> float:
    """고리의 넓이(제곱도). 신발끈 공식이다."""
    return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in pairwise(ring))) / 2


def test_boundary_of_a_seeded_region_is_its_rectangle(database_url):
    result = boundary_of(database_url, "11110515")

    assert result.dong_code == "11110515"
    assert (result.dong_name, result.gu_name) == ("청운효자동", "종로구")
    assert result.boundary_version == date(2026, 10, 1)
    assert result.source == service.boundary_source(date(2026, 10, 1))
    assert result.boundary.type == "MultiPolygon"
    (polygon,) = result.boundary.coordinates
    (ring,) = polygon
    # 고리는 첫 점으로 닫히고 네 모서리가 모두 남는다.
    assert ring[0] == ring[-1]
    assert {tuple(point) for point in ring[:-1]} == {
        (126.96, 37.58),
        (126.97, 37.58),
        (126.97, 37.59),
        (126.96, 37.59),
    }


@pytest.mark.parametrize("code", ["11110999", "99999999", "11110516"])
def test_boundary_of_inactive_or_unknown_region_is_404(database_url, code):
    # 11110999는 없어진 동(is_active = false)이다.
    with pytest.raises(AppError) as raised:
        boundary_of(database_url, code)

    assert (raised.value.status, raised.value.code) == (404, "not_found")


def test_boundary_is_simplified_but_keeps_shape(database_url, add_region):
    radius = 0.005
    add_region("11999001", circle_wkt(127.5, 36.0, radius))

    result = boundary_of(database_url, "11999001")

    (polygon,) = result.boundary.coordinates
    (ring,) = polygon
    # 360개 꼭짓점이 크게 줄어도 모양(넓이·범위)은 허용 오차 안에서 같다.
    assert 5 <= len(ring) < 60
    assert ring[0] == ring[-1]
    assert ring_area(ring) == pytest.approx(math.pi * radius**2, rel=0.02)
    tolerance = 2 * service.BOUNDARY_TOLERANCE_DEG
    assert min(x for x, _ in ring) == pytest.approx(127.5 - radius, abs=tolerance)
    assert max(x for x, _ in ring) == pytest.approx(127.5 + radius, abs=tolerance)
    assert min(y for _, y in ring) == pytest.approx(36.0 - radius, abs=tolerance)
    assert max(y for _, y in ring) == pytest.approx(36.0 + radius, abs=tolerance)


def test_boundary_coordinates_have_at_most_six_decimals(database_url, add_region):
    add_region("11999001", circle_wkt(127.5, 36.0, 0.005))

    (polygon,) = boundary_of(database_url, "11999001").boundary.coordinates

    for x, y in polygon[0]:
        assert round(x, service.BOUNDARY_DECIMALS) == x
        assert round(y, service.BOUNDARY_DECIMALS) == y


def test_boundary_keeps_holes(database_url, add_region):
    add_region(
        "11999002",
        "POLYGON((127.50 36.00,127.52 36.00,127.52 36.02,127.50 36.02,127.50 36.00),"
        "(127.505 36.005,127.515 36.005,127.515 36.015,127.505 36.015,127.505 36.005))",
    )

    (polygon,) = boundary_of(database_url, "11999002").boundary.coordinates

    outer, hole = polygon
    assert outer[0] == outer[-1] and hole[0] == hole[-1]
    # 바깥 고리 넓이에서 구멍을 빼면 0.0004 - 0.0001이다.
    assert ring_area(outer) - ring_area(hole) == pytest.approx(0.0003)


def test_boundary_keeps_every_part_of_a_multipart_region(database_url, add_region):
    add_region(
        "11999003",
        "MULTIPOLYGON(((127.50 36.00,127.51 36.00,127.51 36.01,127.50 36.01,127.50 36.00)),"
        "((127.60 36.10,127.61 36.10,127.61 36.11,127.60 36.11,127.60 36.10)))",
    )

    result = boundary_of(database_url, "11999003")

    assert result.boundary.type == "MultiPolygon"
    assert len(result.boundary.coordinates) == 2


def test_boundary_source_and_date_follow_the_stored_version(database_url, add_region):
    add_region("11999001", circle_wkt(127.5, 36.0, 0.005), version="2027-04-01", name="새동")

    result = boundary_of(database_url, "11999001")

    assert (result.dong_name, result.gu_name) == ("새동", "시험구")
    assert result.boundary_version == date(2027, 4, 1)
    assert "ver20270401" in result.source


def count_statements(url, call):
    """서비스 함수가 실제로 DB에 보낸 문장 수(SCRUM-358)."""
    from sqlalchemy import event

    async def main():
        engine = create_async_engine(url)
        statements = []
        event.listen(
            engine.sync_engine,
            "before_cursor_execute",
            lambda conn, cursor, statement, *rest: statements.append(statement),
        )
        try:
            async with create_session_factory(engine)() as db:
                await call(db)
        finally:
            await engine.dispose()
        return len(statements)

    return asyncio.run(main())


def test_summary_sends_fewer_statements_than_checking_categories_twice(database_url):
    lat, lng = CENTER

    async def before(db):
        # 요약이 업종을 두 번 확인하고 반경 집계와 행정동 통계를 차례로 부르던 방식
        region = await service.find_region(db, lat, lng)
        categories = await service.requested_categories(db, ["korean"])
        await service.radius_stats(db, lat, lng, 500, categories)
        await service.dong_stats(db, region.dong_code, categories, population_suspended=False)

    async def after(db):
        await service.get_area_summary(
            db, lat, lng, 500, ["korean"], logged_in=True, population_suspended=False
        )

    assert count_statements(database_url, after) < count_statements(database_url, before)


# --- 채운 좌표 (SCRUM-362) ---


def test_filled_coordinates_are_used_for_stores_and_radius(database_url):
    """같은 지번·상가정보로 채운 좌표도 A05 지도와 A07 반경 집계에 그대로 쓴다."""
    before_stores = [item.id for item in stores(database_url).items]
    before_radius = radius(database_url, 300).model_dump()
    engine = create_engine(database_url)
    try:
        with engine.begin() as connection:
            connection.execute(
                text(
                    "UPDATE stores SET location_source = CASE WHEN management_no IN "
                    "('A', 'I1', 'O1') THEN 'lot_match' ELSE 'sbiz' END "
                    "WHERE management_no IN ('A', 'C', 'I1', 'O1', 'O3')"
                )
            )
        assert [item.id for item in stores(database_url).items] == before_stores
        assert radius(database_url, 300).model_dump() == before_radius
    finally:
        with engine.begin() as connection:
            connection.execute(text("UPDATE stores SET location_source = NULL"))
        engine.dispose()


# SCRUM-401: 서울 판정, 행정동 확인, 업종 확인을 동시에 실행해도 오류 우선순위는 그대로다.


def stores_error(url, **kwargs):
    with pytest.raises(AppError) as raised:
        stores(url, **kwargs)
    return raised.value.status, raised.value.code


def test_outside_seoul_wins_over_unknown_dong_and_unknown_category(database_url):
    assert stores_error(
        database_url,
        center=(37.70, 127.20),
        dong_code="99999999",
        categories=["not-a-category"],
    ) == (400, "out_of_service_area")


def test_unknown_dong_wins_over_unknown_category(database_url):
    assert stores_error(database_url, dong_code="99999999", categories=["not-a-category"]) == (
        404,
        "not_found",
    )


def test_unknown_category_is_422_inside_seoul(database_url):
    assert stores_error(database_url, categories=["not-a-category"]) == (422, "validation_error")
