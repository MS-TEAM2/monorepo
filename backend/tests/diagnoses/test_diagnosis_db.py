"""실제 PostGIS에서 진단 생성·목록·조회(A09–A11)를 확인한다.

TEST_DATABASE_URL이 없으면 건너뛴다. 그 서버에 임시 DB를 새로 만들어 마이그레이션을 적용하고
끝나면 지운다. 주소에 있는 DB의 내용은 바꾸지 않는다.
"""

import asyncio
import os
import subprocess
import sys
import uuid
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from ai_core.survival.examples import EXAMPLE_SURVIVAL_RESULT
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


def test_other_users_diagnosis_is_hidden(database_url):
    created = create(database_url)

    assert status_of(lambda: get(database_url, created.id, user_id=OTHER)) == 404
    assert listing(database_url, user_id=OTHER).items == []
    assert status_of(lambda: get(database_url, uuid.uuid4())) == 404


def test_list_pages_are_ordered_without_gaps_or_duplicates(database_url):
    ids = [create(database_url).id for _ in range(5)]
    # 만든 시각이 같으면 id 내림차순이다.
    execute(database_url, "UPDATE diagnoses SET created_at = '2026-11-30T00:00:00Z'")

    seen, cursor = [], None
    for _ in range(3):
        page = listing(database_url, limit=2, cursor=cursor)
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
