"""실제 PostGIS에서 마이그레이션의 적용·되돌리기와 제약을 확인한다.

TEST_DATABASE_URL이 없으면 건너뛴다. 그 서버에 임시 DB를 새로 만들어 쓰고 지우므로
주소에 있는 DB의 내용은 바꾸지 않는다. 계정에는 DB를 만들 권한이 있어야 한다.
"""

import os
import subprocess
import sys
import uuid
from pathlib import Path

import pytest
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError

from app.auth import models as _auth_models  # noqa: F401
from app.contracts import models as _contracts_models  # noqa: F401
from app.data_status import models as _data_status_models  # noqa: F401
from app.db import normalize_database_url
from app.diagnoses import models as _diagnoses_models  # noqa: F401
from app.explore import models as _explore_models  # noqa: F401
from app.models import Base
from app.push import models as _push_models  # noqa: F401
from app.users import models as _users_models  # noqa: F401

SERVER_URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not SERVER_URL, reason="TEST_DATABASE_URL이 없음 (PostGIS 필요)")

REPO_ROOT = Path(__file__).resolve().parents[2]
TABLES = {
    "categories",
    "category_mappings",
    "regions",
    "stat_regions",
    "region_code_mappings",
    "stores",
    "region_population",
    "region_store_stats",
    "region_sales",
    "ingest_runs",
    "users",
    "login_attempts",
    "sessions",
    "model_versions",
    "diagnoses",
    "simulations",
    "law_articles",
    "risk_rules",
    "contracts",
    "contract_files",
    "contract_terms",
    "contract_findings",
    "contract_additional_checks",
    "checklist_records",
    "subway_stations",
    "push_devices",
}
SUBWAY_TABLES = {"subway_stations"}
PUSH_TABLES = {"push_devices"}
# 0011까지의 테이블. 0012가 지하철역 테이블을, 0014가 푸시 기기 테이블을 더한다.
TABLES_0011 = TABLES - SUBWAY_TABLES - PUSH_TABLES
CHECKLIST_TABLES = {"checklist_records"}
LOGIN_TABLES = {"users", "login_attempts", "sessions"}
DIAGNOSIS_TABLES = {"model_versions", "diagnoses", "simulations"}
CONTRACT_TABLES = {
    "law_articles",
    "risk_rules",
    "contracts",
    "contract_files",
    "contract_terms",
    "contract_findings",
    "contract_additional_checks",
}


def alembic(url: str, *args: str) -> None:
    # env.py의 로깅 설정이 다른 테스트에 번지지 않게 별도 프로세스로 실행한다.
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
    name = f"migration_test_{uuid.uuid4().hex[:12]}"
    admin = create_engine(server, isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f'CREATE DATABASE "{name}" TEMPLATE template0'))
    try:
        yield server.set(database=name).render_as_string(hide_password=False)
    finally:
        with admin.connect() as connection:
            connection.execute(text(f'DROP DATABASE "{name}" WITH (FORCE)'))
        admin.dispose()


@pytest.fixture(scope="module")
def engine(database_url):
    alembic(database_url, "upgrade", "head")
    engine = create_engine(database_url)
    yield engine
    engine.dispose()


@pytest.fixture
def db(engine):
    """테스트마다 되돌린다."""
    with engine.connect() as connection:
        transaction = connection.begin()
        yield connection
        transaction.rollback()


def table_names(engine) -> set[str]:
    return set(inspect(engine).get_table_names()) - {"alembic_version", "spatial_ref_sys"}


def test_upgrade_downgrade_upgrade(database_url, engine):
    assert table_names(engine) == TABLES
    # 0014는 푸시 기기 테이블 하나를 더한다.
    alembic(database_url, "downgrade", "0013")
    assert table_names(engine) == TABLES - PUSH_TABLES
    alembic(database_url, "upgrade", "head")
    assert table_names(engine) == TABLES
    # 0013은 stores에 좌표 출처 하나를 더한다.
    alembic(database_url, "downgrade", "0012")
    assert "location_source" not in columns_of(engine, "stores")
    alembic(database_url, "upgrade", "head")
    assert columns_of(engine, "stores")["location_source"]["nullable"]
    # 0012는 지하철역 테이블 하나를 더한다.
    alembic(database_url, "downgrade", "0011")
    assert table_names(engine) == TABLES_0011
    alembic(database_url, "upgrade", "head")
    # 0011은 contracts에 source를 더하고 업로드 전용 컬럼의 NULL을 허용한다.
    alembic(database_url, "downgrade", "0010")
    columns = {c["name"]: c for c in inspect(engine).get_columns("contracts")}
    assert "source" not in columns
    assert not columns["page_count"]["nullable"]
    alembic(database_url, "upgrade", "head")
    assert columns_of(engine, "contracts")["source"]["default"] == "'upload'::text"
    # 0009는 체크리스트 기록 테이블 하나를 더한다.
    alembic(database_url, "downgrade", "0008")
    assert table_names(engine) == TABLES_0011 - CHECKLIST_TABLES
    # 0008은 법령 확인 테이블과 contracts의 컬럼 하나를 더한다.
    alembic(database_url, "downgrade", "0007")
    assert table_names(engine) == TABLES_0011 - CHECKLIST_TABLES - {"contract_additional_checks"}
    assert "law_check_status" not in {c["name"] for c in inspect(engine).get_columns("contracts")}
    # 0007은 위험 규칙 기준 데이터만 넣는다.
    alembic(database_url, "downgrade", "0006")
    assert table_names(engine) == TABLES_0011 - CHECKLIST_TABLES - {"contract_additional_checks"}
    assert execute_committed(engine, "SELECT count(*) FROM risk_rules") == [0]
    # 0006은 컬럼 제약만 바꾼다.
    alembic(database_url, "downgrade", "0005")
    assert table_names(engine) == TABLES_0011 - CHECKLIST_TABLES - {"contract_additional_checks"}
    # 리비전마다 그 리비전의 테이블만 사라지고 이전 리비전의 테이블은 남는다.
    alembic(database_url, "downgrade", "0004")
    assert table_names(engine) == TABLES_0011 - CHECKLIST_TABLES - CONTRACT_TABLES
    alembic(database_url, "downgrade", "0003")
    assert (
        table_names(engine) == TABLES_0011 - CHECKLIST_TABLES - CONTRACT_TABLES - DIAGNOSIS_TABLES
    )
    alembic(database_url, "downgrade", "0002")
    assert (
        table_names(engine)
        == TABLES_0011 - CHECKLIST_TABLES - CONTRACT_TABLES - DIAGNOSIS_TABLES - LOGIN_TABLES
    )
    alembic(database_url, "downgrade", "0001")
    assert table_names(engine) == set()
    alembic(database_url, "upgrade", "head")
    assert table_names(engine) == TABLES
    assert execute_committed(engine, "SELECT count(*) FROM risk_rules") == [8]


def columns_of(engine, table: str) -> dict:
    return {c["name"]: c for c in inspect(engine).get_columns(table)}


def insert_located_store(engine, management_no: str, location_source: str | None) -> None:
    """좌표가 있는 매장 하나. 출처를 NULL로 넣으면 0013 이전 행처럼 보인다."""
    execute_committed(
        engine,
        "INSERT INTO stores (source, management_no, status, location, dong_code, ingest_run_id) "
        f"SELECT 'general', '{management_no}', 'open', "
        "ST_SetSRID(ST_MakePoint(126.9, 37.5), 4326), NULL, id FROM ingest_runs LIMIT 1",
    )
    if location_source is not None:
        execute_committed(
            engine,
            f"UPDATE stores SET location_source = '{location_source}' "
            f"WHERE management_no = '{management_no}'",
        )


def located(engine, management_no: str) -> list:
    return execute_committed(
        engine,
        "SELECT location IS NOT NULL FROM stores "
        f"WHERE source = 'general' AND management_no = '{management_no}'",
    )


def test_location_source_backfills_existing_coordinates(database_url, engine):
    execute_committed(
        engine,
        "INSERT INTO ingest_runs (id, dataset, status, started_at) "
        "VALUES (gen_random_uuid(), 'stores_general', 'succeeded', now())",
    )
    try:
        alembic(database_url, "downgrade", "0012")
        execute_committed(
            engine,
            "INSERT INTO stores (source, management_no, status, location, ingest_run_id) "
            "SELECT 'general', m, 'open', CASE WHEN m = 'LS-XY' THEN "
            "ST_SetSRID(ST_MakePoint(126.9, 37.5), 4326) END, id "
            "FROM ingest_runs, unnest(ARRAY['LS-XY', 'LS-NONE']) AS m LIMIT 2",
        )
        alembic(database_url, "upgrade", "head")
        assert execute_committed(
            engine,
            "SELECT location_source FROM stores WHERE management_no IN ('LS-XY', 'LS-NONE') "
            "ORDER BY management_no DESC",
        ) == ["source", None]
    finally:
        alembic(database_url, "upgrade", "head")
        execute_committed(engine, "DELETE FROM stores")
        execute_committed(engine, "DELETE FROM ingest_runs")


def test_downgrade_location_source_clears_only_filled_coordinates(database_url, engine):
    execute_committed(
        engine,
        "INSERT INTO ingest_runs (id, dataset, status, started_at) "
        "VALUES (gen_random_uuid(), 'stores_general', 'succeeded', now())",
    )
    try:
        insert_located_store(engine, "LS-SOURCE", "source")
        insert_located_store(engine, "LS-NULL", None)
        insert_located_store(engine, "LS-LOT", "lot_match")
        insert_located_store(engine, "LS-SBIZ", "sbiz")
        alembic(database_url, "downgrade", "0012")
        assert located(engine, "LS-SOURCE") == [True]
        assert located(engine, "LS-NULL") == [True]
        assert located(engine, "LS-LOT") == [False]
        assert located(engine, "LS-SBIZ") == [False]
    finally:
        alembic(database_url, "upgrade", "head")
        execute_committed(engine, "DELETE FROM stores")
        execute_committed(engine, "DELETE FROM ingest_runs")


def test_downgrade_contract_source_deletes_only_manual_contracts(database_url, engine):
    user_id = uuid.uuid4()
    execute_committed(
        engine,
        f"INSERT INTO users (id, provider, provider_subject, terms_version, terms_agreed_at, "
        f"created_at, last_login_at) VALUES ('{user_id}', 'google', 'source-{user_id}', 'v1', "
        "now(), now(), now())",
    )
    values = "now(), now(), now(), now() + interval '30 days'"
    try:
        execute_committed(
            engine,
            "INSERT INTO contracts (id, user_id, status, source, original_deleted_at, "
            f"created_at, updated_at, expires_at) VALUES (gen_random_uuid(), '{user_id}', "
            f"'confirmed', 'manual', {values})",
        )
        execute_committed(
            engine,
            "INSERT INTO contracts (id, user_id, status, page_count, consent_version, "
            "consented_at, original_deleted_at, created_at, updated_at, expires_at) VALUES "
            f"(gen_random_uuid(), '{user_id}', 'confirmed', 1, 'v1', now(), {values})",
        )
        alembic(database_url, "downgrade", "0010")
        assert execute_committed(
            engine, f"SELECT count(*) FROM contracts WHERE user_id = '{user_id}'"
        ) == [1]
    finally:
        alembic(database_url, "upgrade", "head")
        execute_committed(engine, f"DELETE FROM users WHERE id = '{user_id}'")


def test_models_match_migrations(database_url, engine):
    assert set(Base.metadata.tables) == TABLES
    alembic(database_url, "check")


def test_columns_match_models(engine):
    # `alembic check`는 geometry 타입을 비교하지 못하므로 컬럼 정의를 DB에서 직접 읽는다.
    query = text(
        "SELECT a.attname, format_type(a.atttypid, a.atttypmod), NOT a.attnotnull "
        "FROM pg_attribute a WHERE a.attrelid = to_regclass(:table) "
        "AND a.attnum > 0 AND NOT a.attisdropped"
    )
    with engine.connect() as connection:
        for table in Base.metadata.tables.values():
            actual = {r[0]: (r[1], r[2]) for r in connection.execute(query, {"table": table.name})}
            assert set(actual) == {c.name for c in table.columns}, table.name
            for column in table.columns:
                assert actual[column.name][1] == column.nullable, f"{table.name}.{column.name}"
        types = {
            name: connection.execute(query, {"table": name}).all() for name in ("regions", "stores")
        }
    assert ("boundary", "geometry(MultiPolygon,4326)", False) in types["regions"]
    assert ("location", "geometry(Point,4326)", True) in types["stores"]


def test_indexes(engine):
    with engine.connect() as connection:
        rows = connection.execute(
            text("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'")
        )
        indexes = dict(rows.all())
    expected = {
        "ix_regions_boundary": "USING gist (boundary)",
        "ix_stores_location": "USING gist (location)",
        "ix_stores_location_geography": "USING gist (((location)::geography))",
        "ix_stores_category_id_status": "(category_id, status)",
        "ix_stores_dong_code_licensed_on": "(dong_code, licensed_on)",
        "ix_region_store_stats_latest": "(source_code, category_id, quarter DESC)",
        "ix_region_sales_latest": "(source_code, category_id, quarter DESC)",
        "ix_ingest_runs_dataset_started_at": "(dataset, started_at DESC)",
        "ix_login_attempts_expires_at": "(expires_at)",
        "ix_sessions_user_id": "(user_id)",
        "ix_sessions_expires_at": "(expires_at)",
        "ix_model_versions_is_active": "(is_active) WHERE is_active",
        "ix_diagnoses_user_id": "(user_id)",
        "ix_diagnoses_expires_at": "(expires_at)",
        "ix_diagnoses_user_id_created_at_id": "(user_id, created_at DESC, id DESC)",
        "ix_simulations_diagnosis_id": "(diagnosis_id)",
        "ix_simulations_initial": "(diagnosis_id) WHERE (source = 'initial'::text)",
        "ix_simulations_contract_id_created_at": "(contract_id, created_at DESC)",
        "ix_contracts_user_id": "(user_id)",
        "ix_contracts_diagnosis_id": "(diagnosis_id)",
        "ix_contracts_expires_at": "(expires_at)",
        "ix_contracts_status_updated_at": "(status, updated_at)",
        "ix_contracts_processing": "(user_id) WHERE (status = 'processing'::text)",
        "ix_contracts_user_id_created_at_id": "(user_id, created_at DESC, id DESC)",
        "ix_contract_files_contract_id": "(contract_id)",
        "ix_contract_findings_contract_id": "(contract_id)",
        "ix_contract_additional_checks_contract_id": "(contract_id)",
    }
    for name, definition in expected.items():
        assert definition in indexes.get(name, ""), name


def add_category(db) -> None:
    db.execute(
        text(
            "INSERT INTO categories (id, name, seoul_codes, sort_order) "
            "VALUES ('cafe', '카페', ARRAY['TEST'], 1)"
        )
    )


@pytest.mark.parametrize(
    ("status", "category", "allowed"),
    [
        ("mapped", "cafe", True),
        ("unmapped", None, True),
        ("excluded", None, True),
        ("mapped", None, False),
        ("excluded", "cafe", False),
        ("wrong", None, False),
    ],
)
def test_category_mapping_checks(db, status, category, allowed):
    add_category(db)
    statement = text(
        "INSERT INTO category_mappings (source, source_type, category_id, mapping_status) "
        "VALUES ('general', '테스트', :category, :status)"
    )
    values = {"category": category, "status": status}
    if allowed:
        db.execute(statement, values)
    else:
        with pytest.raises(IntegrityError):
            db.execute(statement, values)


@pytest.mark.parametrize(("dataset", "status"), [("wrong", "running"), ("region_sales", "wrong")])
def test_ingest_run_rejects_unknown_values(db, dataset, status):
    with pytest.raises(IntegrityError):
        db.execute(
            text(
                "INSERT INTO ingest_runs (id, dataset, status, started_at) "
                "VALUES (gen_random_uuid(), :dataset, :status, now())"
            ),
            {"dataset": dataset, "status": status},
        )


def add_store(db, status="open", run_id=None) -> None:
    if run_id is None:
        run_id = db.execute(
            text(
                "INSERT INTO ingest_runs (id, dataset, status, started_at) "
                "VALUES (gen_random_uuid(), 'stores_general', 'running', now()) RETURNING id"
            )
        ).scalar_one()
    db.execute(
        text(
            "INSERT INTO stores (source, management_no, status, location, ingest_run_id) "
            "VALUES ('general', 'TEST-1', :status, "
            "ST_SetSRID(ST_MakePoint(126.9, 37.5), 4326), :run_id)"
        ),
        {"status": status, "run_id": run_id},
    )


@pytest.mark.parametrize(
    ("location_source", "allowed"),
    [("source", True), ("lot_match", True), ("sbiz", True), (None, True), ("kakao", False)],
)
def test_store_location_source_check(db, location_source, allowed):
    add_store(db)
    statement = text("UPDATE stores SET location_source = :value WHERE management_no = 'TEST-1'")
    if allowed:
        db.execute(statement, {"value": location_source})
    else:
        with pytest.raises(IntegrityError):
            db.execute(statement, {"value": location_source})


def test_store_is_unique_per_source_and_management_no(db):
    add_store(db)
    with pytest.raises(IntegrityError):
        add_store(db)


@pytest.mark.parametrize(
    "values", [{"status": "wrong"}, {"run_id": uuid.UUID(int=0)}], ids=["status", "ingest_run"]
)
def test_store_rejects_invalid_values(db, values):
    with pytest.raises(IntegrityError):
        add_store(db, **values)


def test_region_code_mapping_rejects_unknown_relation(db):
    db.execute(
        text(
            "INSERT INTO regions (dong_code, dong_name, gu_name, boundary, boundary_version) "
            "VALUES ('00000000', '동', '구', ST_GeomFromText("
            "'MULTIPOLYGON(((0 0,1 0,1 1,0 0)))', 4326), DATE '2026-10-01')"
        )
    )
    db.execute(text("INSERT INTO stat_regions (source_code, name) VALUES ('00000000', '동')"))
    with pytest.raises(IntegrityError):
        db.execute(
            text(
                "INSERT INTO region_code_mappings (source_code, dong_code, valid_from, relation) "
                "VALUES ('00000000', '00000000', '20254', 'wrong')"
            )
        )


# --- 로그인 테이블 (users, login_attempts, sessions) ---

HASH = "a" * 64
OTHER_HASH = "b" * 64


def test_login_tables_have_only_agreed_columns(engine):
    # 이메일·이름·사진·공급자 토큰은 저장하지 않는다 (스펙 R6).
    expected = {
        "users": {
            "id",
            "provider",
            "provider_subject",
            "terms_version",
            "terms_agreed_at",
            "created_at",
            "last_login_at",
            "deletion_requested_at",
        },
        "login_attempts": {
            "id",
            "state_hash",
            "provider",
            "client",
            "code_challenge",
            "provider_verifier",
            "nonce",
            "terms_version",
            "user_id",
            "exchange_code_hash",
            "created_at",
            "expires_at",
            "callback_at",
            "code_expires_at",
            "consumed_at",
        },
        "sessions": {"id", "user_id", "token_hash", "created_at", "expires_at", "revoked_at"},
    }
    inspector = inspect(engine)
    for table, columns in expected.items():
        assert {c["name"] for c in inspector.get_columns(table)} == columns, table


TERMS_COLUMNS = [
    ("users", "terms_version"),
    ("users", "terms_agreed_at"),
    ("login_attempts", "terms_version"),
]


def nullable(engine, table: str, column: str) -> bool:
    return {c["name"]: c["nullable"] for c in inspect(engine).get_columns(table)}[column]


def execute_committed(engine, sql: str):
    with engine.begin() as connection:
        result = connection.execute(text(sql))
        return result.scalars().all() if result.returns_rows else None


INSERT_UNAGREED_USER = (
    "INSERT INTO users (id, provider, provider_subject, created_at, last_login_at) "
    "VALUES (gen_random_uuid(), 'google', 'unagreed', now(), now())"
)


def test_downgrade_terms_deletes_only_unagreed_login_attempts(database_url, engine):
    assert all(nullable(engine, *column) for column in TERMS_COLUMNS)
    insert = (
        "INSERT INTO login_attempts (id, state_hash, provider, client, code_challenge, "
        "terms_version, created_at, expires_at) VALUES (gen_random_uuid(), '{}', 'google', "
        "'web', 'challenge', {}, now(), now() + interval '10 minutes')"
    )
    execute_committed(engine, insert.format("c" * 64, "NULL"))
    execute_committed(engine, insert.format("d" * 64, "'v1'"))
    try:
        alembic(database_url, "downgrade", "0005")

        assert not any(nullable(engine, *column) for column in TERMS_COLUMNS)
        versions = execute_committed(engine, "SELECT terms_version FROM login_attempts")
        assert versions == ["v1"]
    finally:
        execute_committed(engine, "DELETE FROM login_attempts")
        alembic(database_url, "upgrade", "head")


def test_downgrade_terms_fails_while_unagreed_user_exists(database_url, engine):
    # 계정을 자동으로 지우거나 동의 값을 지어내지 않는다.
    execute_committed(engine, INSERT_UNAGREED_USER)
    try:
        with pytest.raises(AssertionError, match="terms_"):
            alembic(database_url, "downgrade", "0005")

        assert all(nullable(engine, *column) for column in TERMS_COLUMNS)
        assert execute_committed(engine, "SELECT count(*) FROM users") == [1]
    finally:
        execute_committed(engine, "DELETE FROM users")


def add_user(db, provider="google", subject="subject-1") -> uuid.UUID:
    return db.execute(
        text(
            "INSERT INTO users (id, provider, provider_subject, terms_version, "
            "terms_agreed_at, created_at, last_login_at) "
            "VALUES (gen_random_uuid(), :provider, :subject, 'v1', now(), now(), now()) "
            "RETURNING id"
        ),
        {"provider": provider, "subject": subject},
    ).scalar_one()


def add_attempt(
    db, state_hash=HASH, provider="google", client="web", user_id=None, exchange_hash=None
) -> None:
    db.execute(
        text(
            "INSERT INTO login_attempts (id, state_hash, provider, client, code_challenge, "
            "terms_version, user_id, exchange_code_hash, created_at, expires_at) "
            "VALUES (gen_random_uuid(), :state_hash, :provider, :client, 'challenge', 'v1', "
            ":user_id, :exchange_hash, now(), now() + interval '10 minutes')"
        ),
        {
            "state_hash": state_hash,
            "provider": provider,
            "client": client,
            "user_id": user_id,
            "exchange_hash": exchange_hash,
        },
    )


def add_session(db, user_id, token_hash=HASH) -> None:
    db.execute(
        text(
            "INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) "
            "VALUES (gen_random_uuid(), :user_id, :token_hash, now(), now() + interval '30 days')"
        ),
        {"user_id": user_id, "token_hash": token_hash},
    )


def count(db, table: str) -> int:
    return db.execute(text(f"SELECT count(*) FROM {table}")).scalar_one()


def test_same_provider_subject_is_rejected(db):
    add_user(db)
    with pytest.raises(IntegrityError):
        add_user(db)


def test_same_subject_is_allowed_for_different_providers(db):
    # 구글·카카오 계정은 합치지 않는다 (스펙 R6).
    add_user(db, provider="google")
    add_user(db, provider="kakao")

    assert count(db, "users") == 2


def test_user_rejects_unknown_provider(db):
    with pytest.raises(IntegrityError):
        add_user(db, provider="naver")


@pytest.mark.parametrize("values", [{"provider": "naver"}, {"client": "desktop"}])
def test_login_attempt_rejects_unknown_values(db, values):
    with pytest.raises(IntegrityError):
        add_attempt(db, **values)


def test_login_attempt_state_hash_is_unique(db):
    add_attempt(db)
    with pytest.raises(IntegrityError):
        add_attempt(db)


def test_login_attempt_exchange_code_hash_is_unique_when_set(db):
    add_attempt(db, state_hash=HASH, exchange_hash=HASH)
    with pytest.raises(IntegrityError):
        add_attempt(db, state_hash=OTHER_HASH, exchange_hash=HASH)


def test_login_attempts_without_exchange_code_are_allowed(db):
    # 코드를 아직 발급하지 않은 요청은 여러 개일 수 있다.
    add_attempt(db, state_hash=HASH)
    add_attempt(db, state_hash=OTHER_HASH)

    assert count(db, "login_attempts") == 2


def test_login_attempt_rejects_unknown_user(db):
    with pytest.raises(IntegrityError):
        add_attempt(db, user_id=uuid.UUID(int=0))


def test_session_token_hash_is_unique(db):
    user_id = add_user(db)
    add_session(db, user_id)
    with pytest.raises(IntegrityError):
        add_session(db, user_id)


def test_session_rejects_unknown_user(db):
    with pytest.raises(IntegrityError):
        add_session(db, uuid.UUID(int=0))


def test_deleting_user_deletes_sessions_and_login_attempts(db):
    user_id = add_user(db)
    add_session(db, user_id)
    add_attempt(db, user_id=user_id)

    db.execute(text("DELETE FROM users WHERE id = :id"), {"id": user_id})

    assert count(db, "sessions") == 0
    assert count(db, "login_attempts") == 0


# --- 진단 테이블 (model_versions, diagnoses, simulations) ---


def add_region(db, dong_code="11110515") -> None:
    db.execute(
        text(
            "INSERT INTO regions (dong_code, dong_name, gu_name, boundary, boundary_version) "
            "VALUES (:code, '청운효자동', '종로구', "
            "ST_Multi(ST_MakeEnvelope(126.96, 37.58, 126.98, 37.59, 4326)), '2026-10-01')"
        ),
        {"code": dong_code},
    )


def add_model_version(db, name="example-v1", method="logistic", active=False) -> uuid.UUID:
    return db.execute(
        text(
            "INSERT INTO model_versions (id, name, method, data_until, artifact_sha256, "
            "metrics, is_active, created_at) VALUES (gen_random_uuid(), :name, :method, "
            "'2026-11-22', md5(:name) || md5(:name), '{}', :active, now()) RETURNING id"
        ),
        {"name": name, "method": method, "active": active},
    ).scalar_one()


def add_diagnosis(db, user_id, dong_code="11110515", category="cafe", model_version_id=None):
    return db.execute(
        text(
            "INSERT INTO diagnoses (id, user_id, address, location, dong_code, category_id, "
            "cost_input, model_version_id, survival_result, factors, data_basis, "
            "created_at, expires_at) VALUES (gen_random_uuid(), :user_id, '예시 주소', "
            "ST_SetSRID(ST_MakePoint(126.97, 37.585), 4326), :dong_code, :category, '{}', "
            ":model_version_id, '{}', '[]', '{}', now(), now() + interval '30 days') "
            "RETURNING id"
        ),
        {
            "user_id": user_id,
            "dong_code": dong_code,
            "category": category,
            "model_version_id": model_version_id,
        },
    ).scalar_one()


def add_simulation(db, diagnosis_id, source="initial", contract_id=None, comparison=None):
    db.execute(
        text(
            "INSERT INTO simulations (id, diagnosis_id, contract_id, source, inputs, "
            "break_even_sales, assumptions, comparison, created_at) VALUES "
            "(gen_random_uuid(), :diagnosis_id, :contract_id, :source, '{}', 11666667, '[]', "
            "CAST(:comparison AS jsonb), now())"
        ),
        {
            "diagnosis_id": diagnosis_id,
            "contract_id": contract_id,
            "source": source,
            "comparison": comparison,
        },
    )


@pytest.fixture
def diagnosis(db):
    add_category(db)
    add_region(db)
    user_id = add_user(db)
    return user_id, add_diagnosis(db, user_id)


def test_diagnosis_tables_have_only_agreed_columns(engine):
    expected = {
        "model_versions": {
            "id",
            "name",
            "method",
            "data_until",
            "artifact_sha256",
            "metrics",
            "is_active",
            "created_at",
        },
        "diagnoses": {
            "id",
            "user_id",
            "address",
            "location",
            "dong_code",
            "category_id",
            "area_sqm",
            "cost_input",
            "model_version_id",
            "survival_result",
            "factors",
            "data_basis",
            "deletion_requested_at",
            "created_at",
            "expires_at",
        },
        "simulations": {
            "id",
            "diagnosis_id",
            "contract_id",
            "source",
            "inputs",
            "break_even_sales",
            "monthly_profit",
            "affordable_rent",
            "estimated_loss",
            "assumptions",
            "comparison",
            "created_at",
        },
    }
    inspector = inspect(engine)
    for table, columns in expected.items():
        assert {c["name"] for c in inspector.get_columns(table)} == columns, table


def test_diagnosis_location_is_point(engine):
    query = text(
        "SELECT format_type(atttypid, atttypmod) FROM pg_attribute "
        "WHERE attrelid = 'diagnoses'::regclass AND attname = 'location'"
    )
    with engine.connect() as connection:
        assert connection.execute(query).scalar_one() == "geometry(Point,4326)"


def test_deleting_user_deletes_diagnoses_and_simulations(db, diagnosis):
    user_id, diagnosis_id = diagnosis
    add_simulation(db, diagnosis_id)
    add_simulation(db, diagnosis_id, source="user")

    db.execute(text("DELETE FROM users WHERE id = :id"), {"id": user_id})

    assert count(db, "diagnoses") == 0
    assert count(db, "simulations") == 0


def test_deleting_diagnosis_deletes_simulations(db, diagnosis):
    _, diagnosis_id = diagnosis
    add_simulation(db, diagnosis_id)

    db.execute(text("DELETE FROM diagnoses WHERE id = :id"), {"id": diagnosis_id})

    assert count(db, "simulations") == 0


@pytest.mark.parametrize(
    "values",
    [
        {"user_id": uuid.UUID(int=0)},
        {"dong_code": "99999999"},
        {"category": "unknown"},
        {"model_version_id": uuid.UUID(int=0)},
    ],
)
def test_diagnosis_rejects_unknown_references(db, values):
    add_category(db)
    add_region(db)
    user_id = add_user(db)
    with pytest.raises(IntegrityError):
        add_diagnosis(db, **({"user_id": user_id} | values))


def test_diagnosis_keeps_model_version(db):
    add_category(db)
    add_region(db)
    version_id = add_model_version(db)
    add_diagnosis(db, add_user(db), model_version_id=version_id)

    assert count(db, "diagnoses") == 1


def test_model_version_rejects_unknown_method(db):
    with pytest.raises(IntegrityError):
        add_model_version(db, method="xgboost")


def test_model_version_name_is_unique(db):
    add_model_version(db)
    with pytest.raises(IntegrityError):
        add_model_version(db)


def test_only_one_model_version_is_active(db):
    add_model_version(db, name="v1", active=True)
    add_model_version(db, name="v2", active=False)
    add_model_version(db, name="v3", active=False)
    with pytest.raises(IntegrityError):
        add_model_version(db, name="v4", active=True)


def test_only_one_initial_simulation_per_diagnosis(db, diagnosis):
    _, diagnosis_id = diagnosis
    add_simulation(db, diagnosis_id)
    add_simulation(db, diagnosis_id, source="user")
    add_simulation(db, diagnosis_id, source="user")
    with pytest.raises(IntegrityError):
        add_simulation(db, diagnosis_id)


def test_contract_simulation_needs_contract_and_comparison(db, diagnosis):
    user_id, diagnosis_id = diagnosis
    contract_id = add_contract(db, user_id, diagnosis_id=diagnosis_id)
    add_simulation(db, diagnosis_id, source="contract", contract_id=contract_id, comparison="{}")

    assert count(db, "simulations") == 1


@pytest.mark.parametrize(
    ("values", "with_contract"),
    [
        ({"source": "unknown"}, False),
        ({"source": "contract"}, False),
        ({"source": "contract"}, True),
        ({"source": "contract", "comparison": "{}"}, False),
        ({"source": "user"}, True),
        ({"source": "user", "comparison": "{}"}, False),
    ],
)
def test_simulation_rejects_invalid_source_combinations(db, diagnosis, values, with_contract):
    # contract_id는 실제 계약을 가리켜 외래 키가 아니라 CHECK로 거부되는지 확인한다.
    user_id, diagnosis_id = diagnosis
    if with_contract:
        values = values | {"contract_id": add_contract(db, user_id, diagnosis_id=diagnosis_id)}
    with pytest.raises(IntegrityError, match="ck_simulations"):
        add_simulation(db, diagnosis_id, **values)


def test_simulation_rejects_unknown_diagnosis(db):
    with pytest.raises(IntegrityError):
        add_simulation(db, uuid.UUID(int=0))


# --- 계약 테이블 (contracts, contract_files, contract_terms, contract_findings, ...) ---


def add_contract(
    db, user_id, diagnosis_id=None, status="processing", original_deleted=False, **values
) -> uuid.UUID:
    row = {
        "user_id": user_id,
        "diagnosis_id": diagnosis_id,
        "status": status,
        "step": "ocr" if status == "processing" else None,
        "page_count": 2,
        "error_code": None,
        "original_deleted": original_deleted,
    } | values
    return db.execute(
        text(
            "INSERT INTO contracts (id, user_id, diagnosis_id, status, step, page_count, "
            "consent_version, consented_at, original_deleted_at, error_code, created_at, "
            "updated_at, expires_at) VALUES (gen_random_uuid(), :user_id, :diagnosis_id, "
            ":status, :step, :page_count, 'v1', now(), "
            "CASE WHEN :original_deleted THEN now() END, :error_code, now(), now(), "
            "now() + interval '30 days') RETURNING id"
        ),
        row,
    ).scalar_one()


def add_file(db, contract_id, sort_order=1) -> None:
    db.execute(
        text(
            "INSERT INTO contract_files (id, contract_id, sort_order, blob_key) "
            "VALUES (gen_random_uuid(), :contract_id, :sort_order, 'blob-key')"
        ),
        {"contract_id": contract_id, "sort_order": sort_order},
    )


def add_term(db, contract_id, term_key="monthly_rent", confidence=0.96) -> None:
    db.execute(
        text(
            "INSERT INTO contract_terms (contract_id, term_key, extracted_value, confidence) "
            "VALUES (:contract_id, :term_key, '2700000', :confidence)"
        ),
        {"contract_id": contract_id, "term_key": term_key, "confidence": confidence},
    )


def add_rule(db, rule_id="T01", severity="high", law_article_id=None) -> None:
    """시험용 규칙. R01–R08은 0007이 넣어 두었다."""
    db.execute(
        text(
            "INSERT INTO risk_rules (id, title, default_severity, law_article_id, is_active) "
            "VALUES (:id, '원상복구 범위', :severity, :law, true)"
        ),
        {"id": rule_id, "severity": severity, "law": law_article_id},
    )


def add_finding(db, contract_id, rule_id="R02", severity="high", confidence=0.88) -> None:
    db.execute(
        text(
            "INSERT INTO contract_findings (id, contract_id, rule_id, severity, evidence_text, "
            "reason, check_points, question, confidence) VALUES (gen_random_uuid(), "
            ":contract_id, :rule_id, :severity, '원문', '이유', '[]', '질문', :confidence)"
        ),
        {
            "contract_id": contract_id,
            "rule_id": rule_id,
            "severity": severity,
            "confidence": confidence,
        },
    )


def test_contract_tables_have_only_agreed_columns(engine):
    expected = {
        "contracts": {
            "id",
            "user_id",
            "diagnosis_id",
            "status",
            "source",
            "step",
            "page_count",
            "consent_version",
            "consented_at",
            "original_deleted_at",
            "error_code",
            "law_check_status",
            "judgments",
            "created_at",
            "updated_at",
            "expires_at",
        },
        "contract_files": {
            "id",
            "contract_id",
            "sort_order",
            "blob_key",
            "ocr_result_id",
            "ocr_started_at",
            "blob_deleted_at",
            "ocr_deleted_at",
        },
        "contract_terms": {
            "contract_id",
            "term_key",
            "extracted_value",
            "confirmed_value",
            "evidence_text",
            "page_no",
            "confidence",
            "confirmed_at",
        },
        "contract_additional_checks": {
            "id",
            "contract_id",
            "page_no",
            "line_no",
            "evidence_text",
            "reason",
            "check_points",
            "question",
            "laws",
        },
        "contract_findings": {
            "id",
            "contract_id",
            "rule_id",
            "severity",
            "evidence_text",
            "page_no",
            "reason",
            "check_points",
            "suggestion",
            "question",
            "confidence",
        },
        "law_articles": {
            "id",
            "law_name",
            "article_no",
            "body",
            "source_url",
            "effective_on",
            "checked_at",
        },
        "risk_rules": {"id", "title", "default_severity", "law_article_id", "is_active"},
    }
    inspector = inspect(engine)
    for table, columns in expected.items():
        assert {c["name"] for c in inspector.get_columns(table)} == columns, table


def test_contract_without_diagnosis_is_allowed(db):
    add_contract(db, add_user(db))

    assert count(db, "contracts") == 1


def test_deleting_diagnosis_keeps_contract_and_unlinks_it(db, diagnosis):
    user_id, diagnosis_id = diagnosis
    contract_id = add_contract(db, user_id, diagnosis_id=diagnosis_id)
    add_simulation(db, diagnosis_id, source="contract", contract_id=contract_id, comparison="{}")

    db.execute(text("DELETE FROM diagnoses WHERE id = :id"), {"id": diagnosis_id})

    linked = db.execute(
        text("SELECT diagnosis_id FROM contracts WHERE id = :id"), {"id": contract_id}
    ).scalar_one()
    assert linked is None
    # 그 진단으로 만든 계약 반영 계산은 진단과 함께 지워진다.
    assert count(db, "simulations") == 0


def test_deleting_user_deletes_contracts(db):
    user_id = add_user(db)
    contract_id = add_contract(db, user_id)
    add_term(db, contract_id)

    db.execute(text("DELETE FROM users WHERE id = :id"), {"id": user_id})

    assert count(db, "contracts") == 0
    assert count(db, "contract_terms") == 0


def test_deleting_contract_deletes_terms_findings_and_simulations(db, diagnosis):
    user_id, diagnosis_id = diagnosis
    contract_id = add_contract(db, user_id, diagnosis_id=diagnosis_id)
    add_rule(db)
    add_term(db, contract_id)
    add_finding(db, contract_id)
    add_simulation(db, diagnosis_id)
    add_simulation(db, diagnosis_id, source="contract", contract_id=contract_id, comparison="{}")

    db.execute(text("DELETE FROM contracts WHERE id = :id"), {"id": contract_id})

    assert count(db, "contract_terms") == 0
    assert count(db, "contract_findings") == 0
    # 계약 반영 계산만 지워지고 initial 계산은 남는다.
    assert count(db, "simulations") == 1


def test_contract_with_files_cannot_be_deleted_first(db):
    contract_id = add_contract(db, add_user(db))
    add_file(db, contract_id)

    with pytest.raises(IntegrityError):
        db.execute(text("DELETE FROM contracts WHERE id = :id"), {"id": contract_id})


def test_user_with_contract_files_cannot_be_deleted_first(db):
    user_id = add_user(db)
    add_file(db, add_contract(db, user_id))

    with pytest.raises(IntegrityError):
        db.execute(text("DELETE FROM users WHERE id = :id"), {"id": user_id})


def test_diagnosis_with_contract_files_can_be_deleted(db, diagnosis):
    # 진단은 계약을 지우지 않고 연결만 풀므로 원본 파일 행이 있어도 막히지 않는다.
    user_id, diagnosis_id = diagnosis
    add_file(db, add_contract(db, user_id, diagnosis_id=diagnosis_id))

    db.execute(text("DELETE FROM diagnoses WHERE id = :id"), {"id": diagnosis_id})

    assert count(db, "contract_files") == 1


def test_only_one_processing_contract_per_user(db):
    user_id = add_user(db)
    add_contract(db, user_id)
    add_contract(db, user_id, status="failed")
    add_contract(db, user_id, status="confirmed", original_deleted=True)
    # 다른 사용자는 따로 하나씩 가질 수 있다.
    add_contract(db, add_user(db, subject="subject-2"))
    with pytest.raises(IntegrityError):
        add_contract(db, user_id)


@pytest.mark.parametrize("status", ["needs_review", "confirmed"])
def test_analyzed_contract_requires_deleted_original(db, status):
    user_id = add_user(db)
    add_contract(db, user_id, status=status, original_deleted=True)
    with pytest.raises(IntegrityError, match="original_deleted_when_analyzed"):
        add_contract(db, user_id, status=status, original_deleted=False)


@pytest.mark.parametrize(
    "values",
    [
        {"status": "done"},
        {"step": "upload"},
        {"error_code": "unknown"},
        {"page_count": 0},
        {"page_count": 11},
    ],
)
def test_contract_rejects_invalid_values(db, values):
    with pytest.raises(IntegrityError, match="ck_contracts"):
        add_contract(db, add_user(db), **values)


def test_contract_rejects_unknown_law_check_status(db):
    contract_id = add_contract(db, add_user(db))

    with pytest.raises(IntegrityError, match="ck_contracts_law_check_status"):
        db.execute(
            text("UPDATE contracts SET law_check_status = 'skipped' WHERE id = :id"),
            {"id": contract_id},
        )


def test_contract_accepts_failed_with_error_code(db):
    add_contract(db, add_user(db), status="failed", error_code="masking_failed", page_count=10)

    assert count(db, "contracts") == 1


def test_contract_rejects_unknown_diagnosis(db):
    with pytest.raises(IntegrityError):
        add_contract(db, add_user(db), diagnosis_id=uuid.UUID(int=0))


def test_contract_file_order_is_unique(db):
    contract_id = add_contract(db, add_user(db))
    add_file(db, contract_id, sort_order=1)
    add_file(db, contract_id, sort_order=2)
    with pytest.raises(IntegrityError):
        add_file(db, contract_id, sort_order=1)


@pytest.mark.parametrize(
    "term_key",
    [
        "deposit",
        "monthly_rent",
        "management_fee",
        "rent_vat_included",
        "start_date",
        "end_date",
        "annual_increase_rate",
        "early_termination",
        "restoration",
    ],
)
def test_contract_term_accepts_agreed_keys(db, term_key):
    add_term(db, add_contract(db, add_user(db)), term_key=term_key)

    assert count(db, "contract_terms") == 1


@pytest.mark.parametrize("values", [{"term_key": "rent"}, {"confidence": 1.001}])
def test_contract_term_rejects_invalid_values(db, values):
    with pytest.raises(IntegrityError, match="ck_contract_terms"):
        add_term(db, add_contract(db, add_user(db)), **values)


def test_contract_term_is_unique_per_key(db):
    contract_id = add_contract(db, add_user(db))
    add_term(db, contract_id)
    with pytest.raises(IntegrityError):
        add_term(db, contract_id)


@pytest.mark.parametrize("values", [{"severity": "critical"}, {"confidence": -0.001}])
def test_contract_finding_rejects_invalid_values(db, values):
    contract_id = add_contract(db, add_user(db))
    add_rule(db)
    with pytest.raises(IntegrityError, match="ck_contract_findings"):
        add_finding(db, contract_id, **values)


def test_contract_finding_rejects_unknown_rule(db):
    contract_id = add_contract(db, add_user(db))
    with pytest.raises(IntegrityError):
        add_finding(db, contract_id, rule_id="R99")


def test_risk_rule_rejects_unknown_severity(db):
    with pytest.raises(IntegrityError, match="ck_risk_rules"):
        add_rule(db, severity="critical")


def test_risk_rule_rejects_unknown_law_article(db):
    with pytest.raises(IntegrityError):
        add_rule(db, law_article_id="없는 조문")


def test_risk_rules_are_seeded_without_laws(engine):
    rows = execute_committed(
        engine,
        "SELECT id || ':' || default_severity || ':' || (law_article_id IS NULL) || ':' "
        "|| is_active FROM risk_rules ORDER BY id",
    )

    assert rows == [
        "R01:high:true:true",
        "R02:high:true:true",
        "R03:high:true:true",
        "R04:medium:true:true",
        "R05:high:true:true",
        "R06:high:true:true",
        "R07:medium:true:true",
        "R08:medium:true:true",
    ]


def test_downgrade_risk_rules_fails_while_findings_use_them(database_url, engine):
    # 위험 특약 결과를 자동으로 지우지 않는다.
    user_id = execute_committed(
        engine,
        "INSERT INTO users (id, provider, provider_subject, terms_version, terms_agreed_at, "
        "created_at, last_login_at) VALUES (gen_random_uuid(), 'google', 'rule-user', 'v1', "
        "now(), now(), now()) RETURNING id::text",
    )[0]
    contract_id = execute_committed(
        engine,
        "INSERT INTO contracts (id, user_id, status, page_count, consent_version, consented_at, "
        f"original_deleted_at, created_at, updated_at, expires_at) VALUES (gen_random_uuid(), "
        f"'{user_id}', 'needs_review', 1, 'v1', now(), now(), now(), now(), "
        "now() + interval '30 days') RETURNING id::text",
    )[0]
    execute_committed(
        engine,
        "INSERT INTO contract_findings (id, contract_id, rule_id, severity, evidence_text, "
        f"reason, check_points, question, confidence) VALUES (gen_random_uuid(), '{contract_id}', "
        "'R02', 'high', '원문', '이유', '[]', '질문', 0.9)",
    )
    try:
        with pytest.raises(AssertionError):
            alembic(database_url, "downgrade", "0006")

        assert execute_committed(engine, "SELECT count(*) FROM risk_rules") == [8]
    finally:
        execute_committed(engine, "DELETE FROM users")
        alembic(database_url, "upgrade", "head")


# --- 체크리스트 기록 (checklist_records) ---


def add_checklist_category(db, category_id="cafe") -> None:
    db.execute(
        text(
            "INSERT INTO categories (id, name, seoul_codes, sort_order) "
            "VALUES (:id, :name, ARRAY['TEST'], 1) ON CONFLICT DO NOTHING"
        ),
        {"id": category_id, "name": category_id},
    )


def add_checklist_record(db, user_id, category_id="cafe", report_type="휴게음식점") -> None:
    add_checklist_category(db, category_id)
    db.execute(
        text(
            "INSERT INTO checklist_records (user_id, category_id, report_type, created_at, "
            "updated_at) VALUES (:user_id, :category_id, :report_type, now(), now())"
        ),
        {"user_id": user_id, "category_id": category_id, "report_type": report_type},
    )


def test_checklist_records_have_only_agreed_columns(engine):
    query = text(
        "SELECT column_name, data_type, is_nullable FROM information_schema.columns "
        "WHERE table_name = 'checklist_records'"
    )
    with engine.connect() as connection:
        columns = {r[0]: (r[1], r[2]) for r in connection.execute(query)}

    assert columns == {
        "user_id": ("uuid", "NO"),
        "category_id": ("text", "NO"),
        "report_type": ("text", "YES"),
        "conditions": ("jsonb", "NO"),
        "done": ("jsonb", "NO"),
        "created_at": ("timestamp with time zone", "NO"),
        "updated_at": ("timestamp with time zone", "NO"),
    }


def test_checklist_record_arrays_default_to_empty(db):
    user_id = add_user(db)
    add_checklist_record(db, user_id)

    row = db.execute(text("SELECT conditions, done FROM checklist_records")).one()

    assert (row.conditions, row.done) == ([], [])


def test_checklist_record_is_one_per_user(db):
    user_id = add_user(db)
    add_checklist_record(db, user_id)

    with pytest.raises(IntegrityError):
        add_checklist_record(db, user_id, category_id="korean")


@pytest.mark.parametrize("report_type", ["주점", ""])
def test_checklist_record_rejects_unknown_report_type(db, report_type):
    user_id = add_user(db)

    with pytest.raises(IntegrityError):
        add_checklist_record(db, user_id, report_type=report_type)


def test_checklist_record_allows_null_report_type(db):
    user_id = add_user(db)

    add_checklist_record(db, user_id, report_type=None)

    assert count(db, "checklist_records") == 1


def test_checklist_record_rejects_unknown_references(db):
    user_id = add_user(db)
    add_category(db)
    insert = text(
        "INSERT INTO checklist_records (user_id, category_id, created_at, updated_at) "
        "VALUES (:user_id, :category_id, now(), now())"
    )

    with pytest.raises(IntegrityError):
        db.execute(insert, {"user_id": user_id, "category_id": "unknown"})


def test_checklist_record_rejects_unknown_user(db):
    with pytest.raises(IntegrityError):
        add_checklist_record(db, uuid.UUID(int=0))


def test_deleting_user_deletes_checklist_record(db):
    user_id = add_user(db)
    add_checklist_record(db, user_id)

    db.execute(text("DELETE FROM users WHERE id = :id"), {"id": user_id})

    assert count(db, "checklist_records") == 0
