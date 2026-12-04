"""실제 PostGIS에서 A12 진단 삭제와 A19 계약 삭제의 조회 차단, 연결 해제, 삭제 범위를 확인한다.

TEST_DATABASE_URL이 없으면 건너뛴다. 그 서버에 임시 DB를 새로 만들어 마이그레이션을 적용하고
끝나면 지운다. 테스트마다 새 사용자를 만들어 서로 영향을 주지 않는다.
"""

import asyncio
import os
import subprocess
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from app.contracts import service as contracts_service
from app.db import create_engine as create_async_engine
from app.db import create_session_factory, normalize_database_url
from app.diagnoses import service as diagnoses_service
from app.errors import AppError
from app.storage.local import LocalTempFileStore

SERVER_URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not SERVER_URL, reason="TEST_DATABASE_URL이 없음 (PostGIS 필요)")

REPO_ROOT = Path(__file__).resolve().parents[3]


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
    name = f"delete_api_test_{uuid.uuid4().hex[:12]}"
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


def run(url: str, call):
    """세션 하나를 열어 `call(db)`를 실행하고 결과를 돌려준다."""

    async def main():
        engine = create_async_engine(url)
        try:
            async with create_session_factory(engine)() as db:
                return await call(db)
        finally:
            await engine.dispose()

    return asyncio.run(main())


def add_user(url: str) -> uuid.UUID:
    user_id = uuid.uuid4()
    execute(
        url,
        "INSERT INTO users (id, provider, provider_subject, terms_version, terms_agreed_at, "
        "created_at, last_login_at) VALUES (:user, 'google', :subject, 'v1', now(), now(), now())",
        user=user_id,
        subject=f"subject-{user_id}",
    )
    return user_id


def add_diagnosis(url: str, user_id: uuid.UUID, **columns) -> uuid.UUID:
    """진단과 초기 계산. `columns`로 만료·삭제 요청 시각을 바꾼다."""
    diagnosis_id = uuid.uuid4()
    values = {"expires_at": "now() + interval '30 days'", "deletion_requested_at": "NULL"}
    values.update(columns)
    execute(
        url,
        "INSERT INTO diagnoses (id, user_id, address, location, dong_code, category_id, "
        "cost_input, survival_result, factors, data_basis, created_at, expires_at, "
        f"deletion_requested_at) VALUES (:diagnosis, :user, '예시 주소', "  # noqa: S608
        "ST_SetSRID(ST_MakePoint(126.965, 37.585), 4326), '11110515', 'cafe', '{}'::jsonb, "
        "'{}'::jsonb, '[]'::jsonb, '{}'::jsonb, now(), "
        f"{values['expires_at']}, {values['deletion_requested_at']})",
        "INSERT INTO simulations (id, diagnosis_id, source, inputs, break_even_sales, "
        "assumptions, created_at) VALUES (gen_random_uuid(), :diagnosis, 'initial', "
        "'{}'::jsonb, 1, '[]'::jsonb, now())",
        user=user_id,
        diagnosis=diagnosis_id,
    )
    return diagnosis_id


def add_contract(
    url: str,
    user_id: uuid.UUID,
    diagnosis_id: uuid.UUID | None = None,
    status: str = "confirmed",
    blob_key: str | None = None,
    ocr_started: bool = False,
    expires: str = "now() + interval '30 days'",
) -> uuid.UUID:
    """연결 진단이 있으면 계약 반영 계산도 만든다. `blob_key`가 있으면 원본 파일 행도 만든다."""
    contract_id = uuid.uuid4()
    processing = status == "processing"
    execute(
        url,
        "INSERT INTO contracts (id, user_id, diagnosis_id, status, step, page_count, "
        "consent_version, consented_at, original_deleted_at, created_at, updated_at, "
        f"expires_at) VALUES (:contract, :user, :diagnosis, :status, "  # noqa: S608
        f"{"'ocr'" if processing else 'NULL'}, 1, 'v1', now(), "
        f"{'NULL' if processing else 'now()'}, now(), now(), {expires})",
        "INSERT INTO contract_terms (contract_id, term_key) VALUES (:contract, 'monthly_rent')",
        contract=contract_id,
        user=user_id,
        diagnosis=diagnosis_id,
        status=status,
    )
    if diagnosis_id is not None:
        execute(
            url,
            "INSERT INTO simulations (id, diagnosis_id, contract_id, source, inputs, "
            "break_even_sales, assumptions, comparison, created_at) VALUES (gen_random_uuid(), "
            ":diagnosis, :contract, 'contract', '{}'::jsonb, 1, '[]'::jsonb, '{}'::jsonb, now())",
            diagnosis=diagnosis_id,
            contract=contract_id,
        )
    if blob_key is not None:
        execute(
            url,
            "INSERT INTO contract_files (id, contract_id, sort_order, blob_key, ocr_result_id, "
            "ocr_started_at) VALUES (gen_random_uuid(), :contract, 0, :blob_key, :ocr_result_id, "
            ":ocr_started_at)",
            contract=contract_id,
            blob_key=blob_key,
            ocr_result_id="ocr-result" if ocr_started else None,
            ocr_started_at=datetime(2026, 11, 27, tzinfo=UTC) if ocr_started else None,
        )
    return contract_id


def count(url: str, table: str, column: str, value: uuid.UUID) -> int:
    return scalar(url, f"SELECT count(*) FROM {table} WHERE {column} = :value", value=value)  # noqa: S608


def delete_diagnosis(url: str, user_id: uuid.UUID, diagnosis_id: uuid.UUID) -> bool:
    return run(url, lambda db: diagnoses_service.delete_diagnosis(db, user_id, diagnosis_id))


def delete_contract(url: str, store, user_id: uuid.UUID, contract_id: uuid.UUID) -> bool:
    return run(url, lambda db: contracts_service.delete_contract(db, store, user_id, contract_id))


async def save(store) -> str:
    return await store.save(b"original", "application/pdf")


# A12 진단 삭제


def test_deleting_diagnosis_keeps_linked_contract_and_unlinks_it(database_url):
    owner, other = add_user(database_url), add_user(database_url)
    diagnosis = add_diagnosis(database_url, owner)
    contract = add_contract(database_url, owner, diagnosis)
    processing = add_contract(database_url, owner, diagnosis, status="processing")
    others = add_diagnosis(database_url, other)

    assert delete_diagnosis(database_url, owner, diagnosis) is True

    assert count(database_url, "diagnoses", "id", diagnosis) == 0
    # 초기 계산과 이 진단에 연결된 계약으로 만든 계산이 모두 지워진다.
    assert count(database_url, "simulations", "diagnosis_id", diagnosis) == 0
    # 계약은 남고 연결만 풀린다. 처리 중인 계약도 취소하지 않는다.
    for contract_id in (contract, processing):
        assert count(database_url, "contracts", "id", contract_id) == 1
        assert (
            scalar(
                database_url, "SELECT diagnosis_id FROM contracts WHERE id = :id", id=contract_id
            )
            is None
        )
    assert count(database_url, "contract_terms", "contract_id", contract) == 1
    assert (
        scalar(database_url, "SELECT status FROM contracts WHERE id = :id", id=processing)
        == "processing"
    )
    # 다른 사용자의 진단은 그대로다.
    assert count(database_url, "diagnoses", "id", others) == 1
    assert count(database_url, "simulations", "diagnosis_id", others) == 1


@pytest.mark.parametrize(
    "columns",
    [
        {},  # 다른 사용자의 진단(아래에서 소유자를 바꿔 부른다)
        {"deletion_requested_at": "now()"},
        {"expires_at": "now() - interval '1 day'"},
    ],
    ids=["other-user", "already-requested", "expired"],
)
def test_not_visible_diagnosis_is_404_and_untouched(database_url, columns):
    owner, caller = add_user(database_url), add_user(database_url)
    diagnosis = add_diagnosis(database_url, owner, **columns)
    # 소유자가 부르면 요청·만료 조건 때문에, 다른 사용자가 부르면 소유 조건 때문에 404다.
    requester = caller if not columns else owner

    with pytest.raises(AppError) as error:
        delete_diagnosis(database_url, requester, diagnosis)

    assert (error.value.status, error.value.code) == (404, "not_found")
    assert count(database_url, "diagnoses", "id", diagnosis) == 1
    assert count(database_url, "simulations", "diagnosis_id", diagnosis) == 1


def test_diagnosis_cannot_be_deleted_twice(database_url):
    owner = add_user(database_url)
    diagnosis = add_diagnosis(database_url, owner)

    assert delete_diagnosis(database_url, owner, diagnosis) is True
    with pytest.raises(AppError) as error:
        delete_diagnosis(database_url, owner, diagnosis)

    assert error.value.status == 404


# A19 계약 삭제


def test_deleting_contract_removes_its_records_but_keeps_the_diagnosis(database_url, tmp_path):
    owner, other = add_user(database_url), add_user(database_url)
    diagnosis = add_diagnosis(database_url, owner)
    contract = add_contract(database_url, owner, diagnosis)
    others = add_contract(database_url, other)

    assert delete_contract(database_url, LocalTempFileStore(tmp_path), owner, contract) is True

    assert count(database_url, "contracts", "id", contract) == 0
    assert count(database_url, "contract_terms", "contract_id", contract) == 0
    # 이 계약으로 만든 계산만 지워지고, 진단과 초기 계산은 남는다.
    assert count(database_url, "simulations", "contract_id", contract) == 0
    assert count(database_url, "diagnoses", "id", diagnosis) == 1
    assert count(database_url, "simulations", "diagnosis_id", diagnosis) == 1
    assert count(database_url, "contracts", "id", others) == 1


def test_deleting_processing_contract_cancels_it_and_removes_the_original(database_url, tmp_path):
    owner = add_user(database_url)
    store = LocalTempFileStore(tmp_path)
    key = asyncio.run(save(store))
    contract = add_contract(database_url, owner, status="processing", blob_key=key)

    assert delete_contract(database_url, store, owner, contract) is True

    assert count(database_url, "contracts", "id", contract) == 0
    assert count(database_url, "contract_files", "contract_id", contract) == 0
    assert asyncio.run(store.exists(key)) is False


def test_keeps_canceling_contract_until_ocr_copy_is_deleted(database_url, tmp_path):
    # OCR 보관분 삭제는 정리 작업(SCRUM-144·158)이 맡는다. 그 전에는 202이고 조회는 막혀 있다.
    owner = add_user(database_url)
    store = LocalTempFileStore(tmp_path)
    key = asyncio.run(save(store))
    contract = add_contract(
        database_url, owner, status="processing", blob_key=key, ocr_started=True
    )

    assert delete_contract(database_url, store, owner, contract) is False

    assert (
        scalar(database_url, "SELECT status FROM contracts WHERE id = :id", id=contract)
        == "canceling"
    )
    assert asyncio.run(store.exists(key)) is False
    assert (
        scalar(
            database_url, "SELECT blob_key FROM contract_files WHERE contract_id = :id", id=contract
        )
        is None
    )
    # 이미 취소 중이라 다시 지울 수 없다(404).
    with pytest.raises(AppError) as error:
        delete_contract(database_url, store, owner, contract)
    assert error.value.status == 404


@pytest.mark.parametrize("case", ["other-user", "expired"])
def test_not_visible_contract_is_404_and_untouched(database_url, tmp_path, case):
    owner, caller = add_user(database_url), add_user(database_url)
    expires = "now() - interval '1 day'" if case == "expired" else "now() + interval '30 days'"
    contract = add_contract(database_url, owner, expires=expires)
    requester = owner if case == "expired" else caller

    with pytest.raises(AppError) as error:
        delete_contract(database_url, LocalTempFileStore(tmp_path), requester, contract)

    assert (error.value.status, error.value.code) == (404, "not_found")
    assert (
        scalar(database_url, "SELECT status FROM contracts WHERE id = :id", id=contract)
        == "confirmed"
    )


# A39·A40 선택 삭제


def bulk_delete_diagnoses(url: str, user_id: uuid.UUID, ids: list[uuid.UUID]):
    return run(url, lambda db: diagnoses_service.delete_diagnoses(db, user_id, ids))


def bulk_delete_contracts(url: str, store, user_id: uuid.UUID, ids: list[uuid.UUID]):
    return run(url, lambda db: contracts_service.delete_contracts(db, store, user_id, ids))


def test_bulk_deleting_diagnoses_deletes_only_visible_ones_and_unlinks_contracts(database_url):
    owner, other = add_user(database_url), add_user(database_url)
    first = add_diagnosis(database_url, owner)
    second = add_diagnosis(database_url, owner)
    kept = add_diagnosis(database_url, owner)
    others = add_diagnosis(database_url, other)
    requested = add_diagnosis(database_url, owner, deletion_requested_at="now()")
    expired = add_diagnosis(database_url, owner, expires_at="now() - interval '1 day'")
    contract = add_contract(database_url, owner, first)
    missing = uuid.uuid4()
    ids = [first, others, second, requested, expired, missing, first]

    result = bulk_delete_diagnoses(database_url, owner, ids)

    assert result.deleted_ids == [first, second]
    assert result.deleting_ids == []
    # 남의 것, 이미 삭제 요청한 것, 만료, 없는 id는 오류 없이 not_found다. 요청 순서·중복 제거.
    assert result.not_found_ids == [others, requested, expired, missing]
    for diagnosis in (first, second):
        assert count(database_url, "diagnoses", "id", diagnosis) == 0
        assert count(database_url, "simulations", "diagnosis_id", diagnosis) == 0
    # 연결된 계약은 남고 연결만 풀린다.
    assert count(database_url, "contracts", "id", contract) == 1
    assert (
        scalar(database_url, "SELECT diagnosis_id FROM contracts WHERE id = :id", id=contract)
        is None
    )
    # 고르지 않은 것과 남의 것은 그대로다.
    for diagnosis in (kept, others):
        assert count(database_url, "diagnoses", "id", diagnosis) == 1
        assert count(database_url, "simulations", "diagnosis_id", diagnosis) == 1


def test_bulk_delete_diagnoses_twice_is_not_an_error(database_url):
    owner = add_user(database_url)
    ids = [add_diagnosis(database_url, owner), add_diagnosis(database_url, owner)]

    first = bulk_delete_diagnoses(database_url, owner, ids)
    again = bulk_delete_diagnoses(database_url, owner, ids)

    assert first.deleted_ids == ids
    assert (again.deleted_ids, again.deleting_ids, again.not_found_ids) == ([], [], ids)


def test_bulk_deleting_contracts_removes_records_and_originals_but_keeps_diagnosis(
    database_url, tmp_path
):
    owner, other = add_user(database_url), add_user(database_url)
    store = LocalTempFileStore(tmp_path)
    diagnosis = add_diagnosis(database_url, owner)
    linked = add_contract(database_url, owner, diagnosis)
    key = asyncio.run(save(store))
    processing = add_contract(database_url, owner, status="processing", blob_key=key)
    kept = add_contract(database_url, owner)
    others = add_contract(database_url, other)
    expired = add_contract(database_url, owner, expires="now() - interval '1 day'")
    canceling = add_contract(database_url, owner, status="canceling")
    missing = uuid.uuid4()

    result = bulk_delete_contracts(
        database_url, store, owner, [processing, others, linked, expired, canceling, missing]
    )

    assert result.deleted_ids == [processing, linked]
    assert result.deleting_ids == []
    assert result.not_found_ids == [others, expired, canceling, missing]
    for contract in (linked, processing):
        assert count(database_url, "contracts", "id", contract) == 0
        assert count(database_url, "contract_terms", "contract_id", contract) == 0
        assert count(database_url, "simulations", "contract_id", contract) == 0
    # 원본(Blob)과 파일 행도 지워진다.
    assert count(database_url, "contract_files", "contract_id", processing) == 0
    assert asyncio.run(store.exists(key)) is False
    # 연결된 진단과 고르지 않은 계약, 남의 계약은 그대로다.
    assert count(database_url, "diagnoses", "id", diagnosis) == 1
    assert count(database_url, "simulations", "diagnosis_id", diagnosis) == 1
    for contract in (kept, others):
        assert count(database_url, "contracts", "id", contract) == 1


def test_bulk_delete_contracts_reports_deleting_when_ocr_copy_remains(database_url, tmp_path):
    owner = add_user(database_url)
    store = LocalTempFileStore(tmp_path)
    key = asyncio.run(save(store))
    waiting = add_contract(database_url, owner, status="processing", blob_key=key, ocr_started=True)
    done = add_contract(database_url, owner)

    result = bulk_delete_contracts(database_url, store, owner, [waiting, done])

    # 어느 쪽이 남았는지 알 수 없어 요청이 기록된 계약 모두를 deleting으로 알린다.
    assert result.deleted_ids == []
    assert result.deleting_ids == [waiting, done]
    assert (
        scalar(database_url, "SELECT status FROM contracts WHERE id = :id", id=waiting)
        == "canceling"
    )
    # 이미 취소 중이라 다시 보내면 not_found다(조회는 막혀 있다).
    again = bulk_delete_contracts(database_url, store, owner, [waiting])
    assert again.not_found_ids == [waiting]
