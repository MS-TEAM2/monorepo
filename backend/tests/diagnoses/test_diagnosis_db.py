"""실제 PostGIS에서 진단 생성·목록·조회(A09–A11)를 확인한다.

TEST_DATABASE_URL이 없으면 건너뛴다. 그 서버에 임시 DB를 새로 만들어 마이그레이션을 적용하고
끝나면 지운다. 주소에 있는 DB의 내용은 바꾸지 않는다.
"""

import asyncio
import os
import subprocess
import sys
import uuid
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import pandas as pd
import pytest
from pyproj import Transformer
from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import make_url

from ai_core.ingest.coords import SOURCE_CRS, locate
from ai_core.ingest.licenses import SOURCES
from ai_core.ingest.licenses import clean as clean_licenses
from ai_core.ingest.load import load_stores, make_engine
from ai_core.survival.contract import LocationHistory
from ai_core.survival.examples import EXAMPLE_SURVIVAL_RESULT
from ai_core.survival.features import SPOT_COLUMNS, build_features
from app.data_status.service import seoul_today
from app.db import create_engine as create_async_engine
from app.db import create_session_factory, normalize_database_url
from app.diagnoses import service
from app.diagnoses.schemas import DiagnosisCreateRequest
from app.errors import AppError

SERVER_URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not SERVER_URL, reason="TEST_DATABASE_URL이 없음 (PostGIS 필요)")

REPO_ROOT = Path(__file__).resolve().parents[3]
OWNER = uuid.UUID("00000000-0000-4000-8000-0000000000a1")
OTHER = uuid.UUID("00000000-0000-4000-8000-0000000000a2")
MODEL_ID = uuid.UUID("00000000-0000-4000-8000-0000000000c1")

REQUEST = DiagnosisCreateRequest.model_validate(
    {
        "address": "예시 주소",
        "lat": 37.585,
        "lng": 126.965,
        "category_id": "cafe",
        "area_sqm": 33.125,
        "costs": {
            "monthly_rent": 2_500_000,
            "rent_vat_included": False,
            "management_fee": 300_000,
            "labor_cost": 3_000_000,
            "other_fixed_cost": 1_200_000,
            "variable_cost_rate": 0.4,
            "expected_monthly_sales": 13_000_000,
        },
    }
)


class ExampleModel:
    version = "test"

    def predict_survival(self, query):
        return EXAMPLE_SURVIVAL_RESULT


@pytest.fixture(scope="module")
def database_url():
    server = make_url(normalize_database_url(SERVER_URL))
    name = f"diagnosis_test_{uuid.uuid4().hex[:12]}"
    admin = create_engine(server, isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f'CREATE DATABASE "{name}" TEMPLATE template0'))
    url = server.set(database=name).render_as_string(hide_password=False)
    try:
        # env.py의 로깅 설정이 다른 테스트에 번지지 않게 별도 프로세스로 실행한다.
        result = subprocess.run(
            [sys.executable, "-m", "alembic", "-c", "backend/alembic.ini", "upgrade", "head"],
            cwd=REPO_ROOT,
            env={**os.environ, "DATABASE_URL": url},
            capture_output=True,
            text=True,
        )
        assert result.returncode == 0, result.stdout + result.stderr
        seed(url)
        yield url
    finally:
        with admin.connect() as connection:
            connection.execute(text(f'DROP DATABASE "{name}" WITH (FORCE)'))
        admin.dispose()


def execute(url: str, sql: str, **params):
    engine = create_engine(url)
    try:
        with engine.begin() as connection:
            result = connection.execute(text(sql), params)
            return result.mappings().all() if result.returns_rows else None
    finally:
        engine.dispose()


def seed(url: str) -> None:
    execute(
        url,
        "INSERT INTO regions (dong_code, dong_name, gu_name, boundary, boundary_version, "
        "is_active) VALUES ('11110515', '청운효자동', '종로구', "
        "ST_Multi(ST_MakeEnvelope(126.96, 37.58, 126.97, 37.59, 4326)), '2026-10-01', true)",
    )
    execute(
        url,
        "INSERT INTO categories (id, name, seoul_codes, sort_order, is_active) "
        "VALUES ('cafe', '카페', ARRAY['TEST'], 1, true)",
    )
    for user_id in (OWNER, OTHER):
        execute(
            url,
            "INSERT INTO users (id, provider, provider_subject, terms_version, terms_agreed_at, "
            "created_at, last_login_at) "
            "VALUES (:id, 'google', :subject, 'v1', now(), now(), now())",
            id=user_id,
            subject=f"subject-{user_id}",
        )
    execute(
        url,
        "INSERT INTO model_versions (id, name, method, data_until, artifact_sha256, metrics, "
        "is_active, created_at) VALUES (:id, 'example-v1', 'logistic', '2026-11-22', :hash, "
        "'{}'::jsonb, true, now())",
        id=MODEL_ID,
        hash="a" * 64,
    )


@pytest.fixture(autouse=True)
def clean(database_url):
    execute(database_url, "TRUNCATE diagnoses CASCADE")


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


def create(url: str, user_id=OWNER, model=None, request=REQUEST):
    return run(url, lambda db: service.create_diagnosis(db, user_id, request, model))


def get(url: str, diagnosis_id, user_id=OWNER):
    return run(url, lambda db: service.get_diagnosis(db, user_id, diagnosis_id))


def listing(url: str, user_id=OWNER, limit=20, cursor=None):
    return run(url, lambda db: service.list_diagnoses(db, user_id, limit, cursor))


def status_of(call) -> int:
    with pytest.raises(AppError) as error:
        call()
    return error.value.status


@pytest.mark.parametrize("model", [None, ExampleModel()])
def test_detail_returns_what_create_returned(database_url, model):
    created = create(database_url, model=model)

    found = get(database_url, created.id)

    assert found == created
    assert (found.lat, found.lng, found.area_sqm) == (37.585, 126.965, 33.13)
    assert found.costs.deposit == 0
    [row] = execute(database_url, "SELECT model_version_id FROM diagnoses")
    assert row["model_version_id"] == (MODEL_ID if model else None)
    [simulation] = execute(database_url, "SELECT source, diagnosis_id FROM simulations")
    assert (simulation["source"], simulation["diagnosis_id"]) == ("initial", created.id)


def test_detail_keeps_initial_simulation_after_user_simulation(database_url):
    created = create(database_url)
    execute(
        database_url,
        "INSERT INTO simulations (id, diagnosis_id, source, inputs, break_even_sales, "
        "assumptions, created_at) VALUES (gen_random_uuid(), :id, 'user', '{}'::jsonb, 1, "
        "'[]'::jsonb, now() + interval '1 minute')",
        id=created.id,
    )

    assert get(database_url, created.id).simulation == created.simulation


@pytest.mark.parametrize(
    "change",
    [
        "UPDATE diagnoses SET deletion_requested_at = now()",
        "UPDATE diagnoses SET expires_at = now() - interval '1 second'",
    ],
)
def test_deleting_or_expired_diagnosis_is_hidden(database_url, change):
    created = create(database_url)
    execute(database_url, change)

    assert status_of(lambda: get(database_url, created.id)) == 404
    assert listing(database_url).items == []
    assert listing(database_url).total == 0


def test_other_users_diagnosis_is_hidden(database_url):
    created = create(database_url)

    assert status_of(lambda: get(database_url, created.id, user_id=OTHER)) == 404
    assert listing(database_url, user_id=OTHER).items == []
    assert listing(database_url, user_id=OTHER).total == 0
    assert listing(database_url).total == 1
    assert status_of(lambda: get(database_url, uuid.uuid4())) == 404


def test_list_pages_are_ordered_without_gaps_or_duplicates(database_url):
    ids = [create(database_url).id for _ in range(5)]
    # 만든 시각이 같으면 id 내림차순이다.
    execute(database_url, "UPDATE diagnoses SET created_at = '2026-11-30T00:00:00Z'")

    seen, cursor = [], None
    for _ in range(3):
        page = listing(database_url, limit=2, cursor=cursor)
        # 쪽과 관계없이 전체 개수가 같다.
        assert page.total == 5
        seen += [item.id for item in page.items]
        cursor = page.next_cursor

    assert seen == sorted(ids, reverse=True)
    assert cursor is None


def test_list_orders_newest_first(database_url):
    older = create(database_url).id
    newer = create(database_url).id

    page = listing(database_url)

    assert [item.id for item in page.items] == [newer, older]
    assert (page.items[0].dong_name, page.next_cursor) == ("청운효자동", None)


def add_contract(url: str, diagnosis_id, user_id=OWNER, status="needs_review", age=1, days=30):
    contract_id = uuid.uuid4()
    execute(
        url,
        "INSERT INTO contracts (id, user_id, diagnosis_id, status, page_count, consent_version, "
        "consented_at, original_deleted_at, created_at, updated_at, expires_at) VALUES (:id, "
        ":user_id, :diagnosis_id, :status, 1, 'v1', now(), now(), "
        "now() - make_interval(mins => :age), now(), now() + make_interval(days => :days))",
        id=contract_id,
        user_id=user_id,
        diagnosis_id=diagnosis_id,
        status=status,
        age=age,
        days=days,
    )
    return contract_id


def test_detail_lists_only_my_visible_linked_contracts(database_url):
    diagnosis = create(database_url).id
    another = create(database_url).id
    older = add_contract(database_url, diagnosis, status="confirmed", age=10)
    newer = add_contract(database_url, diagnosis, age=5)
    add_contract(database_url, diagnosis, status="canceling")
    add_contract(database_url, diagnosis, days=-1)
    add_contract(database_url, diagnosis, user_id=OTHER)
    add_contract(database_url, another)
    add_contract(database_url, None)

    contracts = get(database_url, diagnosis).contracts

    assert [c.id for c in contracts] == [newer, older]
    execute(database_url, "DELETE FROM contracts")


def test_outside_seoul_saves_nothing(database_url):
    outside = REQUEST.model_copy(update={"lat": 35.1, "lng": 129.0})

    assert status_of(lambda: create(database_url, request=outside)) == 400
    assert execute(database_url, "SELECT id FROM diagnoses") == []


def test_failed_simulation_insert_keeps_no_diagnosis(database_url):
    execute(
        database_url,
        "CREATE FUNCTION reject_simulation() RETURNS trigger LANGUAGE plpgsql AS "
        "$$ BEGIN RAISE EXCEPTION 'rejected'; END $$",
    )
    execute(
        database_url,
        "CREATE TRIGGER reject_simulation BEFORE INSERT ON simulations "
        "FOR EACH ROW EXECUTE FUNCTION reject_simulation()",
    )
    try:
        assert status_of(lambda: create(database_url)) == 503
        assert execute(database_url, "SELECT id FROM diagnoses") == []
    finally:
        execute(database_url, "DROP TRIGGER reject_simulation ON simulations")
        execute(database_url, "DROP FUNCTION reject_simulation()")


# 자리 이력(SCRUM-215). 데이터는 모두 가짜 값이다.

_TO_SOURCE = Transformer.from_crs("EPSG:4326", SOURCE_CRS, always_xy=True)
BASE_DATES = {"general": "2026-11-06", "rest": "2026-11-23", "bakery": "2026-11-24"}


class CapturingModel(ExampleModel):
    def __init__(self):
        self.queries = []

    def predict_survival(self, query):
        self.queries.append(query)
        return super().predict_survival(query)


def license_row(no, licensed, closed=None, *, east=0.0, name=None, uptae="한식", xy=True):
    """원천 CSV 한 행. 위치는 REQUEST 좌표에서 동쪽으로 `east`m."""
    x, y = _TO_SOURCE.transform(REQUEST.lng, REQUEST.lat)
    return {
        "management_no": no,
        "name": name or f"가상식당{no}",
        "source_type": uptae,
        "status_code": "03" if closed else "01",
        "licensed_on": licensed.isoformat(),
        "closed_on": closed.isoformat() if closed else None,
        "area_sqm": "30",
        "road_address": f"서울특별시 가상구 가상로 {no}",
        "lot_address": None,
        "x": str(x + east) if xy else None,
        "y": str(y) if xy else None,
        "source_updated_at": None,
    }


def license_sources(as_of: date) -> dict[str, list[dict]]:
    ago = lambda days: as_of - timedelta(days=days)  # noqa: E731
    return {
        "general": [
            license_row("T", as_of, name="대상매장"),  # 학습 때의 대상 매장 자리
            license_row("old-early", date(2020, 1, 1), date(2020, 6, 1)),
            license_row("year-in", ago(365)),
            license_row("year-out", ago(366)),
            license_row("long", date(2021, 1, 1), date(2023, 1, 1)),
            license_row("near", ago(100), east=1.5),
            license_row("far", ago(100), east=2.5),
            license_row("candidate-only", ago(100), east=8.0),
            license_row("excluded-uptae", ago(100), uptae="편의점"),
            license_row("excluded-name", ago(100), name="가상키즈카페", uptae="기타"),
            license_row("unmapped", ago(100), name="가상상회", uptae="기타"),
            license_row("reversed", ago(100), ago(200)),
            license_row("no-xy", ago(100), xy=False),
            license_row("closed-yesterday", ago(200), ago(1)),
            # 기준일 당일과 이후 자료
            license_row("today", as_of, as_of),
            license_row("future", as_of + timedelta(days=1)),
            license_row("closes-today", ago(50), as_of),
            license_row("closes-later", ago(50), as_of + timedelta(days=1)),
        ],
        "rest": [license_row("cafe", ago(30), uptae="커피숍")],
        "bakery": [license_row("bread", date(2019, 5, 1), uptae="제과점영업")],
    }


def cleaned(name: str, rows: list[dict]):
    """AI 수집 단계 그대로: 정리 → 좌표 변환. 기준일은 원천 갱신일에서 나온다."""
    raw = pd.DataFrame(rows).assign(source_updated_at=f"{BASE_DATES[name]} 10:00:00")
    result = clean_licenses(SOURCES[name], raw)
    result.stores = locate(result.stores, None)
    return result


@pytest.fixture
def licenses(database_url, monkeypatch):
    """가짜 원천을 실제 적재 코드로 DB에 넣고, 같은 매장 표를 돌려준다."""
    monkeypatch.setattr(service.settings, "survival_location_history", True)
    as_of = seoul_today(datetime.now(UTC))

    def load(*names: str) -> pd.DataFrame:
        rows = license_sources(as_of)
        results = {name: cleaned(name, rows[name]) for name in rows}
        engine = make_engine(database_url)
        try:
            for name in names or results:
                load_stores(engine, SOURCES[name], results[name])
        finally:
            engine.dispose()
        return pd.concat([r.stores for r in results.values()], ignore_index=True)

    yield load
    for table in ("stores", "ingest_runs", "category_mappings"):
        execute(database_url, f"DELETE FROM {table}")  # noqa: S608 (고정 이름)
    execute(database_url, "DELETE FROM categories WHERE id <> 'cafe'")
    execute(database_url, "UPDATE categories SET is_active = true")


def diagnose_at_target(url: str, stores: pd.DataFrame):
    """대상 매장의 좌표로 진단한다. 모델에 넘어간 입력도 돌려준다."""
    target = stores[stores["management_no"] == "T"].iloc[0]
    request = REQUEST.model_copy(update={"lat": float(target.lat), "lng": float(target.lon)})
    model = CapturingModel()
    created = create(url, model=model, request=request)
    [query] = model.queries
    return created, query


def test_location_history_matches_training_features(database_url, licenses):
    stores = licenses()
    expected = build_features(
        stores, stores.loc[stores["management_no"] == "T", ["source", "management_no"]]
    )

    created, query = diagnose_at_target(database_url, stores)

    history = query.location_history
    assert [history.spot_open_total, history.spot_open_1y, history.spot_early_close] == (
        expected[SPOT_COLUMNS].iloc[0].tolist()
    )
    # old-early, year-in, year-out, long, near, unmapped, closed-yesterday,
    # closes-today, closes-later, cafe, bread
    assert history == LocationHistory(spot_open_total=11, spot_open_1y=7, spot_early_close=2)
    # 세 원천의 성공 기준일 중 가장 이른 날
    assert created.data_basis.stores == date(2026, 11, 6)


def test_location_history_counts_only_source_coordinates(database_url, licenses):
    """같은 지번 등으로 채운 좌표는 자리 이력에 세지 않는다. NULL과 source는 원천이다."""
    stores = licenses()
    filled = ["near", "year-in"]
    expected = build_features(
        stores[~stores["management_no"].isin(filled)],
        stores.loc[stores["management_no"] == "T", ["source", "management_no"]],
    )
    execute(
        database_url,
        "UPDATE stores SET location_source = 'source' WHERE management_no IN ('old-early', 'long')",
    )
    execute(
        database_url, "UPDATE stores SET location_source = 'lot_match' WHERE management_no = 'near'"
    )
    execute(
        database_url, "UPDATE stores SET location_source = 'sbiz' WHERE management_no = 'year-in'"
    )

    _, query = diagnose_at_target(database_url, stores)

    history = query.location_history
    assert [history.spot_open_total, history.spot_open_1y, history.spot_early_close] == (
        expected[SPOT_COLUMNS].iloc[0].tolist()
    )
    assert history.spot_open_total == 9


def test_location_history_ignores_data_on_or_after_as_of(database_url, licenses):
    stores = licenses()
    _, before = diagnose_at_target(database_url, stores)
    # 당일·이후 인허가를 지우고, 당일·이후 폐업일을 없애도 값이 같다.
    execute(
        database_url,
        "DELETE FROM stores WHERE licensed_on >= :as_of",
        as_of=before.as_of,
    )
    execute(
        database_url,
        "UPDATE stores SET closed_on = NULL WHERE closed_on >= :as_of",
        as_of=before.as_of,
    )

    _, after = diagnose_at_target(database_url, stores)

    assert after.location_history == before.location_history


def test_no_location_history_until_every_license_source_succeeds(database_url, licenses):
    stores = licenses("general", "rest")

    created, query = diagnose_at_target(database_url, stores)

    assert query.location_history is None
    assert created.data_basis.stores is None


def test_list_total_is_correct_past_the_last_page_and_costs_one_statement(database_url):
    # SCRUM-396: 전체 개수를 목록과 같은 문장으로 읽는다. 마지막 쪽을 지난 빈 쪽도 개수가 맞다.
    ids = [create(database_url).id for _ in range(3)]
    execute(database_url, "UPDATE diagnoses SET created_at = '2026-11-30T00:00:00Z'")
    cursor = service.encode_cursor(datetime(2026, 11, 29, tzinfo=UTC), min(ids))

    past_end = listing(database_url, cursor=cursor)

    assert (past_end.items, past_end.next_cursor, past_end.total) == ([], None, 3)

    statements = []

    async def count_statements(db):
        sync_engine = db.bind.sync_engine
        listener = lambda *args: statements.append(args[2])  # noqa: E731
        event.listen(sync_engine, "before_cursor_execute", listener)
        try:
            return await service.list_diagnoses(db, OWNER, 20, None)
        finally:
            event.remove(sync_engine, "before_cursor_execute", listener)

    page = run(database_url, count_statements)

    assert page.total == 3
    assert len(statements) == 1
