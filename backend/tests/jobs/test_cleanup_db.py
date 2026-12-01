"""실제 PostGIS에서 정리 작업이 지우는 것과 남기는 것, 재실행과 재시도를 확인한다.

TEST_DATABASE_URL이 없으면 건너뛴다. 그 서버에 임시 DB를 새로 만들어 마이그레이션을 적용하고
끝나면 지운다. 정리 작업은 DB 전체를 대상으로 하므로 각 테스트는 자기가 만든 행만 확인한다.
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

from app.db import create_engine as create_async_engine
from app.db import create_session_factory, normalize_database_url
from app.jobs.cleanup import run_cleanup
from app.storage.local import LocalTempFileStore

SERVER_URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not SERVER_URL, reason="TEST_DATABASE_URL이 없음 (PostGIS 필요)")

REPO_ROOT = Path(__file__).resolve().parents[3]
FUTURE = "now() + interval '10 days'"
PAST = "now() - interval '1 day'"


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
    name = f"cleanup_test_{uuid.uuid4().hex[:12]}"
    admin = create_engine(server, isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f'CREATE DATABASE "{name}" TEMPLATE template0'))
    url = server.set(database=name).render_as_string(hide_password=False)
    try:
        alembic(url, "upgrade", "head")
        execute(
            url,
            "INSERT INTO regions (dong_code, dong_name, gu_name, boundary, boundary_version, "
            "is_active) VALUES ('11110515', '청운효자동', '종로구', "
            "ST_Multi(ST_MakeEnvelope(126.96, 37.58, 126.97, 37.59, 4326)), '2026-10-01', true)",
            "INSERT INTO categories (id, name, seoul_codes, sort_order, is_active) "
            "VALUES ('cafe', '카페', ARRAY['TEST'], 1, true)",
        )
        yield url
    finally:
        with admin.connect() as connection:
            connection.execute(text(f'DROP DATABASE "{name}" WITH (FORCE)'))
        admin.dispose()


def execute(url: str, *statements: str, **params) -> None:
    engine = create_engine(url)
    try:
        with engine.begin() as connection:
            for statement in statements:
                connection.execute(text(statement), params)
    finally:
        engine.dispose()


def scalar(url: str, query: str, **params):
    engine = create_engine(url)
    try:
        with engine.connect() as connection:
            return connection.execute(text(query), params).scalar()
    finally:
        engine.dispose()


def exists(url: str, table: str, row_id: uuid.UUID) -> bool:
    return scalar(url, f"SELECT count(*) FROM {table} WHERE id = :id", id=row_id) == 1  # noqa: S608


def clean(url: str, store) -> object:
    async def main():
        engine = create_async_engine(url)
        try:
            return await run_cleanup(create_session_factory(engine), store)
        finally:
            await engine.dispose()

    return asyncio.run(main())


def add_user(url: str, consented: bool = True, age_days: int = 1, deleting: bool = False):
    user_id = uuid.uuid4()
    execute(
        url,
        "INSERT INTO users (id, provider, provider_subject, terms_version, terms_agreed_at, "
        "created_at, last_login_at, deletion_requested_at) VALUES (:user, 'google', :subject, "
        "CASE WHEN :consented THEN 'v1' END, CASE WHEN :consented THEN now() END, "
        "now() - make_interval(days => :age), now(), CASE WHEN :deleting THEN now() END)",
        user=user_id,
        subject=f"subject-{user_id}",
        consented=consented,
        age=age_days,
        deleting=deleting,
    )
    return user_id


def add_session(url: str, user_id: uuid.UUID, expires: str) -> uuid.UUID:
    session_id = uuid.uuid4()
    execute(
        url,
        "INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES "
        f"(:id, :user, :hash, now(), {expires})",  # noqa: S608
        id=session_id,
        user=user_id,
        hash=uuid.uuid4().hex * 2,
    )
    return session_id


def add_attempt(url: str, expires: str, code_expires: str) -> uuid.UUID:
    attempt_id = uuid.uuid4()
    execute(
        url,
        "INSERT INTO login_attempts (id, state_hash, provider, client, code_challenge, "
        f"created_at, expires_at, code_expires_at) VALUES (:id, :hash, 'google', 'web', 'c', "  # noqa: S608
        f"now(), {expires}, {code_expires})",
        id=attempt_id,
        hash=uuid.uuid4().hex * 2,
    )
    return attempt_id


def add_diagnosis(url: str, user_id: uuid.UUID, expires: str, requested: bool = False):
    diagnosis_id = uuid.uuid4()
    execute(
        url,
        "INSERT INTO diagnoses (id, user_id, address, location, dong_code, category_id, "
        "cost_input, survival_result, factors, data_basis, created_at, expires_at, "
        "deletion_requested_at) VALUES (:id, :user, '예시 주소', "  # noqa: S608
        "ST_SetSRID(ST_MakePoint(126.965, 37.585), 4326), '11110515', 'cafe', '{}'::jsonb, "
        "'{}'::jsonb, '[]'::jsonb, '{}'::jsonb, now(), "
        f"{expires}, {'now()' if requested else 'NULL'})",
        id=diagnosis_id,
        user=user_id,
    )
    return diagnosis_id


def add_contract(
    url: str,
    user_id: uuid.UUID,
    expires: str = FUTURE,
    status: str = "confirmed",
    diagnosis_id: uuid.UUID | None = None,
):
    contract_id = uuid.uuid4()
    processing = status == "processing"
    execute(
        url,
        "INSERT INTO contracts (id, user_id, diagnosis_id, status, step, page_count, "
        "consent_version, consented_at, original_deleted_at, created_at, updated_at, "
        "expires_at) VALUES (:id, :user, :diagnosis, :status, "  # noqa: S608
        f"CASE WHEN :processing THEN 'ocr' END, 1, 'v1', now(), "
        f"CASE WHEN :processing THEN NULL ELSE now() END, now(), now(), {expires})",
        id=contract_id,
        user=user_id,
        diagnosis=diagnosis_id,
        status=status,
        processing=processing,
    )
    return contract_id


def add_file(
    url: str,
    contract_id: uuid.UUID,
    blob_key: str | None = None,
    ocr_started_hours_ago: int | None = None,
    ocr_result_id: str | None = None,
):
    execute(
        url,
        "INSERT INTO contract_files (id, contract_id, sort_order, blob_key, ocr_result_id, "
        "ocr_started_at) VALUES (gen_random_uuid(), :contract, 0, :blob_key, :ocr_result_id, "
        "CASE WHEN CAST(:hours AS integer) IS NULL THEN NULL "
        "ELSE now() - make_interval(hours => CAST(:hours AS integer)) END)",
        contract=contract_id,
        blob_key=blob_key,
        ocr_result_id=ocr_result_id,
        hours=ocr_started_hours_ago,
    )


async def save(store) -> str:
    return await store.save(b"original", "application/pdf")


class FailingStore(LocalTempFileStore):
    async def _remove(self, key: str) -> None:
        raise OSError("blob unavailable")


def test_expired_sessions_are_deleted_but_user_data_stays(database_url, tmp_path):
    user = add_user(database_url)
    expired = add_session(database_url, user, PAST)
    active = add_session(database_url, user, FUTURE)
    diagnosis = add_diagnosis(database_url, user, FUTURE)
    contract = add_contract(database_url, user)

    report = clean(database_url, LocalTempFileStore(tmp_path))

    assert report.failed == []
    assert not exists(database_url, "sessions", expired)
    assert exists(database_url, "sessions", active)
    # 세션이 만료돼도 사용자 자료는 지우지 않는다.
    assert exists(database_url, "users", user)
    assert exists(database_url, "diagnoses", diagnosis)
    assert exists(database_url, "contracts", contract)


def test_login_attempts_are_deleted_only_when_state_and_code_have_expired(database_url, tmp_path):
    no_code = add_attempt(database_url, PAST, "NULL")
    code_expired = add_attempt(database_url, PAST, PAST)
    code_alive = add_attempt(database_url, PAST, FUTURE)
    state_alive = add_attempt(database_url, FUTURE, "NULL")

    clean(database_url, LocalTempFileStore(tmp_path))

    assert not exists(database_url, "login_attempts", no_code)
    assert not exists(database_url, "login_attempts", code_expired)
    assert exists(database_url, "login_attempts", code_alive)
    assert exists(database_url, "login_attempts", state_alive)


def test_expired_diagnosis_is_deleted_and_linked_contract_stays_unlinked(database_url, tmp_path):
    user = add_user(database_url)
    expired = add_diagnosis(database_url, user, PAST)
    requested = add_diagnosis(database_url, user, FUTURE, requested=True)
    alive = add_diagnosis(database_url, user, FUTURE)
    contract = add_contract(database_url, user, diagnosis_id=expired)

    clean(database_url, LocalTempFileStore(tmp_path))

    assert not exists(database_url, "diagnoses", expired)
    assert not exists(database_url, "diagnoses", requested)
    assert exists(database_url, "diagnoses", alive)
    # 진단이 만료돼도 계약은 자기 만료까지 남고 연결만 풀린다.
    assert exists(database_url, "contracts", contract)
    assert (
        scalar(database_url, "SELECT diagnosis_id FROM contracts WHERE id = :id", id=contract)
        is None
    )


def test_expired_contracts_are_canceled_and_purged_with_their_originals(database_url, tmp_path):
    user = add_user(database_url)
    store = LocalTempFileStore(tmp_path)
    key = asyncio.run(save(store))
    expired = add_contract(database_url, user, expires=PAST)
    running = add_contract(database_url, user, expires=PAST, status="processing")
    add_file(database_url, running, blob_key=key)
    alive = add_contract(database_url, user)

    report = clean(database_url, store)

    assert report.failed == []
    assert not exists(database_url, "contracts", expired)
    assert not exists(database_url, "contracts", running)
    assert asyncio.run(store.exists(key)) is False
    assert exists(database_url, "contracts", alive)


def test_ocr_started_without_id_is_closed_after_24_hours(database_url, tmp_path):
    user = add_user(database_url)
    store = LocalTempFileStore(tmp_path)
    old = add_contract(database_url, user, status="canceling")
    add_file(database_url, old, ocr_started_hours_ago=25)
    recent = add_contract(database_url, user, status="canceling")
    add_file(database_url, recent, ocr_started_hours_ago=23)
    with_id = add_contract(database_url, user, status="canceling")
    add_file(database_url, with_id, ocr_started_hours_ago=48, ocr_result_id="ocr-result")

    clean(database_url, store)

    # 24시간이 지난 ID 없는 행은 같은 실행에서 닫혀 계약까지 지워진다.
    assert not exists(database_url, "contracts", old)
    # 24시간 전이거나 결과 ID가 있는 행은 남는다(ID가 있는 OCR 보관분 삭제는 SCRUM-144).
    for contract in (recent, with_id):
        assert (
            scalar(database_url, "SELECT status FROM contracts WHERE id = :id", id=contract)
            == "canceling"
        )


def test_unconsented_users_are_deleted_after_seven_days(database_url, tmp_path):
    old = add_user(database_url, consented=False, age_days=8)
    old_session = add_session(database_url, old, FUTURE)
    recent = add_user(database_url, consented=False, age_days=6)
    consented = add_user(database_url, consented=True, age_days=30)

    report = clean(database_url, LocalTempFileStore(tmp_path))

    assert report.failed == []
    assert not exists(database_url, "users", old)
    assert not exists(database_url, "sessions", old_session)
    assert exists(database_url, "users", recent)
    assert exists(database_url, "users", consented)


def test_user_who_requested_deletion_is_purged_with_all_data(database_url, tmp_path):
    user = add_user(database_url, deleting=True)
    session = add_session(database_url, user, FUTURE)
    diagnosis = add_diagnosis(database_url, user, FUTURE)
    contract = add_contract(database_url, user)
    other = add_user(database_url)

    clean(database_url, LocalTempFileStore(tmp_path))

    for table, row in (
        ("users", user),
        ("sessions", session),
        ("diagnoses", diagnosis),
        ("contracts", contract),
    ):
        assert not exists(database_url, table, row)
    assert exists(database_url, "users", other)


def test_failed_deletion_is_retried_and_rerun_is_safe(database_url, tmp_path):
    user = add_user(database_url)
    store = LocalTempFileStore(tmp_path)
    key = asyncio.run(save(store))
    contract = add_contract(database_url, user, expires=PAST, status="processing")
    add_file(database_url, contract, blob_key=key)

    # 원본을 지우지 못하면 계약은 취소 중으로 남고 원본 키도 그대로다.
    first = clean(database_url, FailingStore(tmp_path))
    assert first.failed == []
    assert first.counts["contracts_remaining"] >= 1
    assert (
        scalar(database_url, "SELECT status FROM contracts WHERE id = :id", id=contract)
        == "canceling"
    )
    assert (
        scalar(
            database_url, "SELECT blob_key FROM contract_files WHERE contract_id = :id", id=contract
        )
        == key
    )

    # 다음 실행이 이어서 지운다. 그 뒤 다시 실행해도 같은 상태다.
    clean(database_url, store)
    assert not exists(database_url, "contracts", contract)
    assert asyncio.run(store.exists(key)) is False
    again = clean(database_url, store)
    assert again.failed == []
    assert not exists(database_url, "contracts", contract)
