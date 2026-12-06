"""실제 PostGIS에서 계약서 업로드(A15)와 분석 작업, 조회(A16), 조건 확인(A17), 반영(A18),
목록(A32), 진단 연결(A33), 직접 작성(A41)을 확인한다.

TEST_DATABASE_URL이 없으면 건너뛴다. 그 서버에 임시 DB를 새로 만들어 마이그레이션을 적용하고
끝나면 지운다. 주소에 있는 DB의 내용은 바꾸지 않는다.
"""

import asyncio
import json
import os
import subprocess
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest
from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import make_url

from ai_core.contract import clause_judge, extract, law_review
from ai_core.contract.extract_fake import FakeLlmClient
from ai_core.contract.law_search import LawArticle, LawHit
from ai_core.contract.law_search_fake import FakeEmbedder, FakeLawSearcher
from ai_core.contract.ocr import OcrPage
from ai_core.contract.ocr_fake import FakeOcrClient
from ai_core.contract.pii_detect import PiiDetectionError
from app.contracts import service
from app.contracts.schemas import (
    ContractApplyRequest,
    ContractClauseCreateRequest,
    ContractDiagnosisLinkRequest,
    ContractManualCreateRequest,
    ContractTermsUpdateRequest,
)
from app.db import create_engine as create_async_engine
from app.db import create_session_factory, normalize_database_url
from app.diagnoses.service import encode_cursor
from app.errors import AppError
from app.jobs.cleanup import run_cleanup
from app.storage.local import LocalTempFileStore
from app.users import service as users_service

SERVER_URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not SERVER_URL, reason="TEST_DATABASE_URL이 없음 (PostGIS 필요)")

REPO_ROOT = Path(__file__).resolve().parents[3]
OWNER = uuid.UUID("00000000-0000-4000-8000-0000000000a1")
OTHER = uuid.UUID("00000000-0000-4000-8000-0000000000a2")
DIAGNOSIS = uuid.UUID("00000000-0000-4000-8000-0000000000b1")
TERM_KEYS = [
    "deposit",
    "monthly_rent",
    "management_fee",
    "rent_vat_included",
    "start_date",
    "end_date",
    "annual_increase_rate",
    "early_termination",
    "restoration",
]
EXIT = {
    "month": 12,
    "obligation_months": 6,
    "restoration_cost": 5_000_000,
    "penalty_amount": None,
    "penalty_covers_remaining_rent": None,
}
SNAPSHOT = {
    "monthly_rent": 2_500_000,
    "break_even_sales": 11_666_667,
    "monthly_profit": 800_000,
    "estimated_loss": 21_800_000,
}


@pytest.fixture(scope="module")
def database_url():
    server = make_url(normalize_database_url(SERVER_URL))
    name = f"contract_test_{uuid.uuid4().hex[:12]}"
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
        "INSERT INTO law_articles (id, law_name, article_no, body, source_url, effective_on, "
        "checked_at) VALUES ('L1', '상가건물 임대차보호법', '제10조', '원문', "
        "'https://law.example.test/1', '2025-01-01', '2026-11-25T00:00:00Z')",
    )
    # R01–R08은 마이그레이션 0007이 넣는다. 조회 시험을 위해 R01에만 법령을 잇는다.
    execute(url, "UPDATE risk_rules SET law_article_id = 'L1' WHERE id = 'R01'")


@pytest.fixture(autouse=True)
def clean(database_url):
    execute(database_url, "TRUNCATE contracts, diagnoses CASCADE")
    execute(
        database_url,
        "INSERT INTO diagnoses (id, user_id, address, location, dong_code, category_id, "
        "cost_input, survival_result, factors, data_basis, created_at, expires_at) VALUES "
        "(:id, :user_id, '예시 주소', ST_SetSRID(ST_MakePoint(126.965, 37.585), 4326), "
        "'11110515', 'cafe', '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, '{}'::jsonb, now(), "
        "now() + interval '30 days')",
        id=DIAGNOSIS,
        user_id=OWNER,
    )


def add_contract(url, status="needs_review", user_id=OWNER, diagnosis_id=DIAGNOSIS, days=30):
    contract_id = uuid.uuid4()
    analyzed = status in ("needs_review", "confirmed")
    execute(
        url,
        "INSERT INTO contracts (id, user_id, diagnosis_id, status, step, page_count, "
        "consent_version, consented_at, original_deleted_at, error_code, created_at, "
        "updated_at, expires_at) VALUES (:id, :user_id, :diagnosis_id, :status, :step, 1, 'v1', "
        "now(), :deleted, :error, now(), now(), now() + make_interval(days => :days))",
        id=contract_id,
        user_id=user_id,
        diagnosis_id=diagnosis_id,
        status=status,
        step="ocr" if status == "processing" else None,
        deleted=None if not analyzed else "2026-11-30T00:00:00Z",
        error="timeout" if status == "failed" else None,
        days=days,
    )
    if analyzed:
        for key in TERM_KEYS:
            execute(
                url,
                "INSERT INTO contract_terms (contract_id, term_key, extracted_value, "
                "evidence_text, page_no, confidence) VALUES (:id, :key, CAST(:value AS jsonb), "
                "'근거', 1, 0.9)",
                id=contract_id,
                key=key,
                value=json.dumps(2_700_000 if key == "monthly_rent" else None),
            )
        execute(
            url,
            "INSERT INTO contract_findings (id, contract_id, rule_id, severity, evidence_text, "
            "page_no, reason, check_points, question, confidence) VALUES "
            "(gen_random_uuid(), :id, 'R01', 'high', '원문 1', 1, '이유', '[\"확인\"]', "
            "'질문', 0.88),"
            "(gen_random_uuid(), :id, 'R02', 'medium', '원문 2', 2, '이유', '[]', '질문', 0.7)",
            id=contract_id,
        )
    return contract_id


def add_application(url, contract_id):
    simulation_id = uuid.uuid4()
    comparison = {"before": SNAPSHOT, "after": SNAPSHOT, "term_changes": []}
    execute(
        url,
        "INSERT INTO simulations (id, diagnosis_id, contract_id, source, inputs, "
        "break_even_sales, assumptions, comparison, created_at) VALUES (:id, :diagnosis_id, "
        ":contract_id, 'contract', CAST(:inputs AS jsonb), 1, '[\"가정\"]', "
        "CAST(:comparison AS jsonb), now())",
        id=simulation_id,
        diagnosis_id=DIAGNOSIS,
        contract_id=contract_id,
        inputs=json.dumps({"costs": {}, "exit": EXIT, "applied_terms": ["monthly_rent"]}),
        comparison=json.dumps(comparison),
    )
    return simulation_id


def run(url: str, call):
    async def main():
        engine = create_async_engine(url)
        try:
            async with create_session_factory(engine)() as db:
                return await call(db)
        finally:
            await engine.dispose()

    return asyncio.run(main())


def get(url, contract_id, user_id=OWNER):
    return run(url, lambda db: service.get_contract(db, user_id, contract_id))


def update(url, contract_id, terms: dict, complete=False, user_id=OWNER):
    body = ContractTermsUpdateRequest.model_validate(
        {
            "terms": [{"term_key": k, "confirmed_value": v} for k, v in terms.items()],
            "complete": complete,
        }
    )
    return run(url, lambda db: service.update_terms(db, user_id, contract_id, body))


def error_of(call) -> tuple[int, str]:
    with pytest.raises(AppError) as error:
        call()
    return error.value.status, error.value.code


FULL = {"monthly_rent": 2_700_000, "start_date": "2026-12-01", "end_date": "2028-11-30"}


def test_analyzed_contract_detail(database_url):
    contract_id = add_contract(database_url)
    simulation_id = add_application(database_url, contract_id)

    detail = get(database_url, contract_id)

    assert (detail.status, detail.step, detail.original_deleted) == ("needs_review", None, True)
    assert detail.diagnosis_id == DIAGNOSIS
    assert [t.term_key for t in detail.terms] == TERM_KEYS
    rent = detail.terms[1]
    assert (rent.extracted_value, rent.confirmed_value, rent.confidence) == (2_700_000, None, 0.9)
    assert [f.rule_id for f in detail.findings] == ["R01", "R02"]
    assert detail.findings[0].law.article_no == "제10조"
    assert detail.findings[1].law is None
    assert detail.application.simulation_id == simulation_id
    assert detail.application.exit.month == 12
    assert detail.application.assumptions == ["가정"]
    assert detail.notice == "법률 자문이 아닌 검토 보조입니다"


@pytest.mark.parametrize("status", ["processing", "failed"])
def test_unfinished_contract_has_no_terms_or_findings(database_url, status):
    contract_id = add_contract(database_url, status=status)

    detail = get(database_url, contract_id)

    assert (detail.terms, detail.findings, detail.application) == ([], [], None)
    assert detail.original_deleted is False
    assert detail.step == ("ocr" if status == "processing" else None)
    assert detail.error_code == ("timeout" if status == "failed" else None)


@pytest.mark.parametrize(
    "change",
    [
        "UPDATE diagnoses SET deletion_requested_at = now()",
        "UPDATE diagnoses SET expires_at = now() - interval '1 second'",
    ],
)
def test_hidden_diagnosis_hides_link_and_application(database_url, change):
    contract_id = add_contract(database_url)
    add_application(database_url, contract_id)
    execute(database_url, change)

    # A17도 A16과 같은 응답을 준다.
    for detail in (get(database_url, contract_id), update(database_url, contract_id, {})):
        assert (detail.diagnosis_id, detail.application) == (None, None)


def test_unlinked_contract(database_url):
    contract_id = add_contract(database_url, diagnosis_id=None)

    assert get(database_url, contract_id).diagnosis_id is None


@pytest.mark.parametrize(
    ("status", "user_id", "days"),
    [("canceling", OWNER, 30), ("needs_review", OTHER, 30), ("needs_review", OWNER, -1)],
)
def test_hidden_contract_is_404(database_url, status, user_id, days):
    contract_id = add_contract(database_url, status=status, user_id=user_id, days=days)

    assert error_of(lambda: get(database_url, contract_id))[0] == 404
    assert error_of(lambda: update(database_url, contract_id, FULL))[0] == 404
    assert error_of(lambda: get(database_url, uuid.uuid4()))[0] == 404


def confirmed_values(url, contract_id) -> dict:
    rows = execute(
        url,
        "SELECT term_key, confirmed_value, confirmed_at FROM contract_terms "
        "WHERE contract_id = :id",
        id=contract_id,
    )
    return {r["term_key"]: (r["confirmed_value"], r["confirmed_at"] is not None) for r in rows}


def status_of(url, contract_id) -> str:
    [row] = execute(url, "SELECT status FROM contracts WHERE id = :id", id=contract_id)
    return row["status"]


def test_confirm_then_reopen(database_url):
    contract_id = add_contract(database_url)

    detail = update(database_url, contract_id, FULL, complete=True)

    assert detail.status == "confirmed"
    values = confirmed_values(database_url, contract_id)
    assert values["monthly_rent"] == (2_700_000, True)
    assert values["start_date"] == ("2026-12-01", True)
    assert values["deposit"] == (None, False)
    assert {t.term_key: t.confirmed_value for t in detail.terms}["end_date"].isoformat() == (
        "2028-11-30"
    )

    reopened = update(database_url, contract_id, {"monthly_rent": None})

    assert reopened.status == "needs_review"
    assert confirmed_values(database_url, contract_id)["monthly_rent"] == (None, False)


def test_editing_confirmed_contract_deletes_its_application(database_url):
    contract_id = add_contract(database_url)
    update(database_url, contract_id, FULL, complete=True)
    add_application(database_url, contract_id)

    # 값을 바꾸지 않아도 confirmed에서 부르면 계산을 지운다.
    detail = update(database_url, contract_id, {}, complete=True)

    assert (detail.status, detail.application) == ("confirmed", None)
    rows = execute(
        database_url, "SELECT id FROM simulations WHERE contract_id = :id", id=contract_id
    )
    assert rows == []


def test_editing_needs_review_contract_keeps_application(database_url):
    contract_id = add_contract(database_url)
    add_application(database_url, contract_id)

    assert update(database_url, contract_id, {"deposit": 1}).application is not None


@pytest.mark.parametrize(
    ("status", "code"), [("processing", "contract_processing"), ("failed", "contract_failed")]
)
def test_unfinished_contract_update_is_409(database_url, status, code):
    contract_id = add_contract(database_url, status=status)

    assert error_of(lambda: update(database_url, contract_id, FULL)) == (409, code)
    assert status_of(database_url, contract_id) == status


@pytest.mark.parametrize(
    ("terms", "code"),
    [
        ({**FULL, "deposit": -1}, "invalid_term"),
        ({"monthly_rent": 2_700_000, "start_date": "2026-12-01"}, "terms_incomplete"),
    ],
)
def test_rejected_update_saves_nothing(database_url, terms, code):
    contract_id = add_contract(database_url)

    assert error_of(lambda: update(database_url, contract_id, terms, complete=True)) == (
        422,
        code,
    )
    assert all(
        not confirmed for _, confirmed in confirmed_values(database_url, contract_id).values()
    )
    assert status_of(database_url, contract_id) == "needs_review"


def test_missing_term_row_is_created(database_url):
    contract_id = add_contract(database_url)
    execute(
        database_url,
        "DELETE FROM contract_terms WHERE contract_id = :id AND term_key = 'deposit'",
        id=contract_id,
    )

    update(database_url, contract_id, {"deposit": 30_000_000})

    assert confirmed_values(database_url, contract_id)["deposit"] == (30_000_000, True)


def test_concurrent_updates_both_apply(database_url):
    contract_id = add_contract(database_url)

    async def both(db_factory):
        async def one(terms):
            async with db_factory() as db:
                body = ContractTermsUpdateRequest.model_validate(
                    {
                        "terms": [{"term_key": k, "confirmed_value": v} for k, v in terms.items()],
                        "complete": False,
                    }
                )
                return await service.update_terms(db, OWNER, contract_id, body)

        await asyncio.gather(one({"deposit": 1}), one({"management_fee": 2}))

    async def main():
        engine = create_async_engine(database_url)
        try:
            await both(create_session_factory(engine))
        finally:
            await engine.dispose()

    asyncio.run(main())

    values = confirmed_values(database_url, contract_id)
    assert (values["deposit"][0], values["management_fee"][0]) == (1, 2)


# A18 계약 조건 반영

COSTS = {
    "deposit": 30_000_000,
    "monthly_rent": 2_500_000,
    "rent_vat_included": False,
    "management_fee": 300_000,
    "labor_cost": 3_000_000,
    "other_fixed_cost": 1_200_000,
    "variable_cost_rate": 0.4,
    "expected_monthly_sales": 13_000_000,
    "key_money": 0,
    "facility_cost": 0,
}
SURVIVAL = {"available": True, "model_version": "example-v1", "points": [], "reason": None}


def confirmed_contract(url, values: dict, status="confirmed", **kwargs):
    """분석이 끝난 계약을 만들고 `values`만 확인값으로 둔다. 진단 입력은 COSTS다."""
    execute(
        url,
        "UPDATE diagnoses SET cost_input = CAST(:costs AS jsonb), "
        "survival_result = CAST(:survival AS jsonb)",
        costs=json.dumps(COSTS),
        survival=json.dumps(SURVIVAL),
    )
    contract_id = add_contract(url, status=status, **kwargs)
    for key, value in values.items():
        execute(
            url,
            "UPDATE contract_terms SET confirmed_value = CAST(:value AS jsonb), "
            "confirmed_at = now() WHERE contract_id = :id AND term_key = :key",
            id=contract_id,
            key=key,
            value=json.dumps(value),
        )
    return contract_id


def apply(url, contract_id, user_id=OWNER, **exit_values):
    body = ContractApplyRequest.model_validate(
        {"exit": {"month": 12, "obligation_months": 6, "restoration_cost": 5_000_000} | exit_values}
    )
    return run(url, lambda db: service.apply_contract(db, user_id, contract_id, body))


def contract_simulations(url, contract_id):
    return execute(
        url,
        "SELECT id, diagnosis_id, source, inputs, break_even_sales, monthly_profit, "
        "affordable_rent, estimated_loss, assumptions, comparison FROM simulations "
        "WHERE contract_id = :id ORDER BY created_at",
        id=contract_id,
    )


def test_apply_saves_contract_simulation(database_url):
    contract_id = confirmed_contract(database_url, {**FULL, "deposit": 35_000_000})

    result = apply(database_url, contract_id)

    assert (result.before.break_even_sales, result.after.break_even_sales) == (
        11_666_667,
        12_000_000,
    )
    assert (result.before.estimated_loss, result.after.estimated_loss) == (21_800_000, 23_000_000)
    assert [c.term_key for c in result.term_changes] == [
        "deposit",
        "monthly_rent",
        "start_date",
        "end_date",
    ]
    [row] = contract_simulations(database_url, contract_id)
    assert (row["id"], row["diagnosis_id"], row["source"]) == (
        result.simulation_id,
        DIAGNOSIS,
        "contract",
    )
    assert (row["break_even_sales"], row["monthly_profit"], row["affordable_rent"]) == (
        12_000_000,
        600_000,
        3_300_000,
    )
    assert row["estimated_loss"] == 23_000_000
    assert row["inputs"]["applied_terms"] == ["monthly_rent"]
    assert row["inputs"]["costs"]["monthly_rent"] == 2_700_000
    assert row["comparison"]["after"] == result.after.model_dump(mode="json")
    assert row["assumptions"] == result.assumptions
    # A16은 같은 값을 application으로 보여 준다.
    assert get(database_url, contract_id).application == result


def test_apply_uses_only_confirmed_values(database_url):
    # 추출값(월세 270만)은 있지만 확인하지 않았다. 확인한 것은 기간뿐이다.
    contract_id = confirmed_contract(
        database_url, {"start_date": "2026-12-01", "end_date": "2028-11-30"}
    )

    result = apply(database_url, contract_id)

    assert result.after == result.before
    assert result.after.monthly_rent == 2_500_000
    [row] = contract_simulations(database_url, contract_id)
    assert row["inputs"]["applied_terms"] == []
    assert row["inputs"]["costs"] == COSTS


def test_apply_keeps_survival_and_diagnosis(database_url):
    contract_id = confirmed_contract(database_url, FULL)
    query = "SELECT cost_input, survival_result, factors, model_version_id FROM diagnoses"
    [before] = execute(database_url, query)

    apply(database_url, contract_id)

    [after] = execute(database_url, query)
    assert dict(after) == dict(before)
    assert after["survival_result"] == SURVIVAL


def test_applying_twice_keeps_both_and_detail_shows_latest(database_url):
    contract_id = confirmed_contract(database_url, FULL)

    apply(database_url, contract_id)
    latest = apply(database_url, contract_id, month=24)

    assert len(contract_simulations(database_url, contract_id)) == 2
    detail = get(database_url, contract_id)
    assert detail.application.simulation_id == latest.simulation_id
    assert detail.application.exit.month == 24


@pytest.mark.parametrize(
    ("status", "code"),
    [
        ("processing", "contract_not_confirmed"),
        ("needs_review", "contract_not_confirmed"),
        ("failed", "contract_failed"),
    ],
)
def test_unconfirmed_contract_is_409(database_url, status, code):
    contract_id = confirmed_contract(database_url, {}, status=status)

    assert error_of(lambda: apply(database_url, contract_id)) == (409, code)
    assert contract_simulations(database_url, contract_id) == []


@pytest.mark.parametrize(
    "change",
    [
        None,
        "UPDATE diagnoses SET deletion_requested_at = now()",
        "UPDATE diagnoses SET expires_at = now() - interval '1 second'",
    ],
)
def test_unlinked_contract_is_409(database_url, change):
    if change is None:
        contract_id = confirmed_contract(database_url, FULL, diagnosis_id=None)
    else:
        contract_id = confirmed_contract(database_url, FULL)
        execute(database_url, change)

    assert error_of(lambda: apply(database_url, contract_id)) == (409, "contract_not_linked")
    assert contract_simulations(database_url, contract_id) == []


@pytest.mark.parametrize(
    ("status", "user_id", "days"),
    [("canceling", OWNER, 30), ("confirmed", OTHER, 30), ("confirmed", OWNER, -1)],
)
def test_hidden_contract_apply_is_404(database_url, status, user_id, days):
    contract_id = confirmed_contract(database_url, FULL, status=status, user_id=user_id, days=days)

    assert error_of(lambda: apply(database_url, contract_id))[0] == 404
    assert error_of(lambda: apply(database_url, uuid.uuid4()))[0] == 404
    assert contract_simulations(database_url, contract_id) == []


# A15 계약서 업로드

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + "임대인 홍길동".encode()
JPG_BYTES = b"\xff\xd8\xff\xe0" + b"0" * 10


class RecordingAnalyzer:
    """분석 작업을 시작하지 않고 넘겨받은 값만 모은다(작업 자체는 아래 run_analysis 시험)."""

    def __init__(self):
        self.started = []

    def start(self, contract_id, files):
        self.started.append((contract_id, files))


def upload(
    url,
    store,
    files=(PNG_BYTES, JPG_BYTES),
    user_id=OWNER,
    diagnosis_id=DIAGNOSIS,
    analyzer=None,
):
    analyzer = analyzer or RecordingAnalyzer()
    return run(
        url,
        lambda db: service.create_contract(
            db,
            store,
            analyzer,
            user_id,
            list(files),
            consent_version="contract-draft-2026-12-06",
            consented=True,
            diagnosis_id=diagnosis_id,
        ),
    )


def contract_rows(url):
    return execute(
        url,
        "SELECT id, user_id, diagnosis_id, status, step, page_count, consent_version, "
        "error_code, original_deleted_at, expires_at - created_at AS kept FROM contracts",
    )


def file_rows(url, contract_id):
    return execute(
        url,
        "SELECT sort_order, blob_key, blob_deleted_at, ocr_result_id FROM contract_files "
        "WHERE contract_id = :id ORDER BY sort_order",
        id=contract_id,
    )


def test_upload_saves_contract_files_and_originals(database_url, tmp_path, caplog):
    store = LocalTempFileStore(tmp_path)
    analyzer = RecordingAnalyzer()

    accepted = upload(database_url, store, analyzer=analyzer)

    assert (accepted.status, accepted.step) == ("processing", "ocr")
    [row] = contract_rows(database_url)
    assert row["id"] == accepted.id
    assert (row["user_id"], row["diagnosis_id"]) == (OWNER, DIAGNOSIS)
    assert (row["status"], row["step"], row["page_count"]) == ("processing", "ocr", 2)
    assert row["consent_version"] == "contract-draft-2026-12-06"
    assert row["kept"].days == 30
    files = file_rows(database_url, accepted.id)
    assert [f["sort_order"] for f in files] == [0, 1]
    # 보낸 순서대로 저장했고, 파일명이 아니라 서버가 만든 키를 쓴다.
    assert [(tmp_path / f["blob_key"]).read_bytes() for f in files] == [PNG_BYTES, JPG_BYTES]
    assert "홍길동" not in caplog.text
    # 원본을 다 올린 뒤 같은 키·순서로 분석 작업을 시작한다.
    [(contract_id, started)] = analyzer.started
    assert contract_id == accepted.id
    assert [(f.blob_key, f.media_type, f.data) for f in started] == [
        (files[0]["blob_key"], "image/png", PNG_BYTES),
        (files[1]["blob_key"], "image/jpeg", JPG_BYTES),
    ]


def test_upload_without_diagnosis(database_url, tmp_path):
    accepted = upload(database_url, LocalTempFileStore(tmp_path), diagnosis_id=None)

    assert contract_rows(database_url)[0]["diagnosis_id"] is None
    assert accepted.status == "processing"


@pytest.mark.parametrize(
    "change",
    [
        "UPDATE diagnoses SET user_id = :other",
        "UPDATE diagnoses SET deletion_requested_at = now()",
        "UPDATE diagnoses SET expires_at = now() - interval '1 second'",
    ],
)
def test_hidden_diagnosis_is_404_and_saves_nothing(database_url, tmp_path, change):
    execute(database_url, change, **({"other": OTHER} if ":other" in change else {}))

    assert error_of(lambda: upload(database_url, LocalTempFileStore(tmp_path)))[0] == 404
    assert (
        error_of(
            lambda: upload(database_url, LocalTempFileStore(tmp_path), diagnosis_id=uuid.uuid4())
        )[0]
        == 404
    )
    assert contract_rows(database_url) == []
    assert list(tmp_path.iterdir()) == []


def test_second_upload_while_processing_is_409(database_url, tmp_path):
    store = LocalTempFileStore(tmp_path)
    upload(database_url, store)
    saved = sorted(tmp_path.iterdir())

    assert error_of(lambda: upload(database_url, store)) == (409, "contract_processing")
    assert len(contract_rows(database_url)) == 1
    # 막힌 업로드의 원본은 올리지 않는다.
    assert sorted(tmp_path.iterdir()) == saved


@pytest.mark.parametrize("status", ["failed", "needs_review", "confirmed"])
def test_finished_contract_does_not_block_new_upload(database_url, tmp_path, status):
    add_contract(database_url, status=status)

    upload(database_url, LocalTempFileStore(tmp_path))

    assert sorted(r["status"] for r in contract_rows(database_url)) == sorted(
        [status, "processing"]
    )


def test_other_users_processing_contract_does_not_block(database_url, tmp_path):
    add_contract(database_url, status="processing", user_id=OTHER, diagnosis_id=None)

    upload(database_url, LocalTempFileStore(tmp_path))

    assert len(contract_rows(database_url)) == 2


def test_concurrent_uploads_keep_one_processing_contract(database_url, tmp_path):
    store = LocalTempFileStore(tmp_path)

    async def main():
        engine = create_async_engine(database_url)
        factory = create_session_factory(engine)

        async def one():
            async with factory() as db:
                return await service.create_contract(
                    db,
                    store,
                    RecordingAnalyzer(),
                    OWNER,
                    [PNG_BYTES],
                    consent_version="contract-draft-2026-12-06",
                    consented=True,
                    diagnosis_id=None,
                )

        try:
            return await asyncio.gather(one(), one(), return_exceptions=True)
        finally:
            await engine.dispose()

    results = asyncio.run(main())

    errors = [r for r in results if isinstance(r, AppError)]
    assert [(e.status, e.code) for e in errors] == [(409, "contract_processing")]
    assert len(contract_rows(database_url)) == 1
    assert len(list(tmp_path.iterdir())) == 1


class FailingStore(LocalTempFileStore):
    """두 번째 파일부터 저장에 실패한다."""

    saved = 0

    async def _put(self, key, data, content_type):
        if self.saved:
            raise OSError("disk full")
        self.saved += 1
        await super()._put(key, data, content_type)


def test_failed_original_upload_deletes_originals_and_fails_contract(database_url, tmp_path):
    analyzer = RecordingAnalyzer()
    assert error_of(lambda: upload(database_url, FailingStore(tmp_path), analyzer=analyzer)) == (
        503,
        "service_unavailable",
    )
    assert analyzer.started == []

    [row] = contract_rows(database_url)
    assert (row["status"], row["step"]) == ("failed", None)
    assert row["error_code"] == "service_unavailable"
    assert row["original_deleted_at"] is not None
    assert list(tmp_path.iterdir()) == []
    files = file_rows(database_url, row["id"])
    assert all(f["blob_key"] is None and f["blob_deleted_at"] is not None for f in files)
    # 실패한 계약은 다음 업로드를 막지 않는다.
    upload(database_url, LocalTempFileStore(tmp_path))


# 분석 작업 (SCRUM-226). 외부 서비스는 가짜로 바꾼다.

# 가짜 계약서 한 쪽. 실제 계약서가 아니다.
LINES = (
    "임대차 계약서",
    # 부가세 표기가 없으면 R04가 코드로 더해진다(SCRUM-229). 이 시험은 R02만 본다.
    "월 차임 2,700,000원(부가세 별도)",
    "임차인은 모든 시설을 원상복구한다",
)
TERMS_ANSWER = {"monthly_rent": {"value": 2_700_000, "page": 1, "line": 2, "confidence": 0.95}}
FINDINGS_ANSWER = [{"rule_id": "R02", "page": 1, "line": 3, "confidence": 0.9}]


class FakeDetector:
    def __init__(self, error=None, on_detect=None):
        self.error = error
        self.on_detect = on_detect

    async def detect(self, texts):
        if self.on_detect:
            self.on_detect()
        if self.error is not None:
            raise self.error
        return [[] for _ in texts]


def fake_llm(error=False, on_call=None):
    def answer(system, user):
        if on_call:
            on_call()
        if system == extract.SYSTEM_PROMPT:
            return json.dumps({"terms": TERMS_ANSWER})
        return json.dumps({"findings": FINDINGS_ANSWER})

    return FakeLlmClient(answer, error=error)


def services(ocr=None, detector=None, llm=None):
    return service.AnalysisServices(
        ocr=ocr or FakeOcrClient((OcrPage(1, LINES, 0.99),)),
        detector=detector or FakeDetector(),
        llm=llm or fake_llm(),
    )


def uploaded(url, store):
    """올린 계약과 분석 작업에 넘길 파일. 작업은 아직 돌지 않았다."""
    analyzer = RecordingAnalyzer()
    accepted = upload(url, store, analyzer=analyzer)
    [(contract_id, files)] = analyzer.started
    assert contract_id == accepted.id
    return contract_id, files


def analyze(url, store, contract_id, files, used):
    async def main():
        engine = create_async_engine(url)
        try:
            await service.run_analysis(
                create_session_factory(engine), store, used, contract_id, files
            )
        finally:
            await engine.dispose()

    asyncio.run(main())


def analysis_files(url, contract_id):
    return execute(
        url,
        "SELECT blob_key, blob_deleted_at, ocr_result_id, ocr_started_at, ocr_deleted_at "
        "FROM contract_files WHERE contract_id = :id ORDER BY sort_order",
        id=contract_id,
    )


def contract_state(url, contract_id):
    [row] = execute(
        url,
        "SELECT status, step, error_code, original_deleted_at FROM contracts WHERE id = :id",
        id=contract_id,
    )
    return row


def saved_counts(url, contract_id):
    def count(table):
        query = f"SELECT count(*) AS n FROM {table} WHERE contract_id = :id"
        return execute(url, query, id=contract_id)[0]["n"]

    return count("contract_terms"), count("contract_findings")


def test_analysis_saves_terms_and_findings_then_needs_review(database_url, tmp_path, caplog):
    store = LocalTempFileStore(tmp_path)
    contract_id, files = uploaded(database_url, store)

    analyze(database_url, store, contract_id, files, services())

    state = contract_state(database_url, contract_id)
    assert (state["status"], state["step"], state["error_code"]) == ("needs_review", None, None)
    assert state["original_deleted_at"] is not None
    # 원본과 OCR 보관분을 모두 지웠다.
    assert list(tmp_path.iterdir()) == []
    for row in analysis_files(database_url, contract_id):
        assert (row["blob_key"], row["ocr_result_id"]) == (None, None)
        assert None not in (row["blob_deleted_at"], row["ocr_started_at"], row["ocr_deleted_at"])
    # 조건 9개와 특약. 추출하지 못한 조건은 SQL NULL이다.
    rows = execute(
        database_url,
        "SELECT term_key, extracted_value, extracted_value IS NULL AS empty, evidence_text, "
        "page_no, confidence, confirmed_value FROM contract_terms WHERE contract_id = :id",
        id=contract_id,
    )
    terms = {row["term_key"]: row for row in rows}
    assert set(terms) == set(TERM_KEYS)
    rent = terms["monthly_rent"]
    assert (rent["extracted_value"], rent["evidence_text"], rent["page_no"]) == (
        2_700_000,
        LINES[1],
        1,
    )
    assert float(rent["confidence"]) == 0.95
    assert terms["deposit"]["empty"] is True
    assert all(row["confirmed_value"] is None for row in rows)
    detail = get(database_url, contract_id)
    [finding] = detail.findings
    assert (finding.rule_id, finding.evidence_text, finding.law, finding.suggestion) == (
        "R02",
        LINES[2],
        None,
        None,
    )
    # 로그에 계약서 내용이 없다.
    for secret in ("2,700,000", "원상복구한다", "홍길동"):
        assert secret not in caplog.text


@pytest.mark.parametrize(
    ("used", "code"),
    [
        (lambda: services(ocr=FakeOcrClient(wait_error="unreadable")), "unreadable"),
        (
            lambda: services(ocr=FakeOcrClient(wait_error="service_unavailable")),
            "service_unavailable",
        ),
        (lambda: services(ocr=FakeOcrClient(start_error="timeout")), "timeout"),
        (
            lambda: services(detector=FakeDetector(error=PiiDetectionError("timeout"))),
            "masking_failed",
        ),
        (lambda: services(llm=fake_llm(error=True)), "analysis_failed"),
    ],
)
def test_failed_step_marks_contract_failed_and_deletes_originals(
    database_url, tmp_path, used, code
):
    store = LocalTempFileStore(tmp_path)
    contract_id, files = uploaded(database_url, store)

    analyze(database_url, store, contract_id, files, used())

    state = contract_state(database_url, contract_id)
    assert (state["status"], state["step"], state["error_code"]) == ("failed", None, code)
    assert list(tmp_path.iterdir()) == []
    assert saved_counts(database_url, contract_id) == (0, 0)
    if code != "timeout":
        assert state["original_deleted_at"] is not None


def test_ocr_start_error_leaves_deletion_to_cleanup(database_url, tmp_path):
    # OCR 요청에 실패해 결과 ID를 받지 못했다. 보관분은 서비스의 24시간 자동 삭제에 남는다.
    store = LocalTempFileStore(tmp_path)
    contract_id, files = uploaded(database_url, store)

    used = services(ocr=FakeOcrClient(start_error="timeout"))
    analyze(database_url, store, contract_id, files, used)

    assert contract_state(database_url, contract_id)["original_deleted_at"] is None
    [first, second] = analysis_files(database_url, contract_id)
    assert first["ocr_started_at"] is not None and first["ocr_deleted_at"] is None
    # 첫 파일이 실패하면 남은 파일은 시작하지 않는다.
    assert second["ocr_started_at"] is None


def test_ocr_retention_not_deleted_keeps_contract_out_of_review(database_url, tmp_path):
    store = LocalTempFileStore(tmp_path)
    contract_id, files = uploaded(database_url, store)
    ocr = FakeOcrClient((OcrPage(1, LINES, 0.99),), delete_failures=6)

    # 실제 재시도 간격(1·2초)을 파일마다 기다린다.
    analyze(database_url, store, contract_id, files, services(ocr=ocr))

    state = contract_state(database_url, contract_id)
    assert (state["status"], state["error_code"]) == ("failed", "service_unavailable")
    assert state["original_deleted_at"] is None
    assert saved_counts(database_url, contract_id) == (0, 0)
    # 정리 작업이 다시 지울 수 있게 결과 ID를 남긴다.
    assert all(row["ocr_result_id"] for row in analysis_files(database_url, contract_id))
    assert list(tmp_path.iterdir()) == []


@pytest.mark.parametrize("when", ["masking", "analysis"])
def test_canceled_contract_saves_no_result(database_url, tmp_path, when):
    store = LocalTempFileStore(tmp_path)
    contract_id, files = uploaded(database_url, store)

    def cancel():
        execute(
            database_url,
            "UPDATE contracts SET status = 'canceling' WHERE id = :id",
            id=contract_id,
        )

    used = (
        services(detector=FakeDetector(on_detect=cancel))
        if when == "masking"
        else services(llm=fake_llm(on_call=cancel))
    )
    analyze(database_url, store, contract_id, files, used)

    assert contract_state(database_url, contract_id)["status"] == "canceling"
    assert saved_counts(database_url, contract_id) == (0, 0)
    assert list(tmp_path.iterdir()) == []


# 삭제 요청 뒤 OCR 시작 차단 (SCRUM-244)

ALL_LINES = (OcrPage(1, LINES, 0.99),)


class HookOcrClient(FakeOcrClient):
    """파일을 받은 직후(결과 ID를 돌려주기 전)에 `on_sent`를 한 번 실행한다."""

    def __init__(self, on_sent, **kwargs):
        super().__init__(ALL_LINES, **kwargs)
        self.on_sent = on_sent

    async def start(self, data, content_type):
        result_id = await super().start(data, content_type)
        hook, self.on_sent = self.on_sent, None
        if hook is not None:
            await hook()
        return result_id


def ocr_starts(ocr) -> int:
    return sum(action == "start" for action, _ in ocr.calls)


def with_session(url, scenario):
    """한 이벤트 루프에서 `scenario(session_factory)`를 실행한다."""

    async def main():
        engine = create_async_engine(url)
        try:
            return await scenario(create_session_factory(engine))
        finally:
            await engine.dispose()

    return asyncio.run(main())


async def delete_in_new_session(factory, call):
    async with factory() as db:
        return await call(db)


def add_deletable_user(url) -> uuid.UUID:
    user_id = uuid.uuid4()
    execute(
        url,
        "INSERT INTO users (id, provider, provider_subject, terms_version, terms_agreed_at, "
        "created_at, last_login_at) VALUES (:id, 'google', :subject, 'v1', now(), now(), now())",
        id=user_id,
        subject=f"subject-{user_id}",
    )
    return user_id


async def expire_and_clean(db, store, contract_id):
    await db.execute(
        text("UPDATE contracts SET expires_at = now() - interval '1 second' WHERE id = :id"),
        {"id": contract_id},
    )
    await db.commit()
    now = datetime.now(UTC)
    await service.expire_contracts(db, now)
    await service.purge_all_canceling_contracts(db, store, now)


DELETIONS = {
    # A19, A02, A30, 만료 정리 작업(SCRUM-158)
    "delete_contract": lambda db, store, user, contract: service.delete_contract(
        db, store, user, contract
    ),
    "delete_my_data": lambda db, store, user, contract: users_service.delete_my_data(
        db, store, user
    ),
    "delete_me": lambda db, store, user, contract: users_service.delete_me(db, store, user),
    "expiry_cleanup": lambda db, store, user, contract: expire_and_clean(db, store, contract),
}


@pytest.mark.parametrize("deletion", DELETIONS)
def test_waiting_job_sends_nothing_to_ocr_after_deletion(database_url, tmp_path, deletion):
    store = LocalTempFileStore(tmp_path)
    user_id = add_deletable_user(database_url)
    analyzer = RecordingAnalyzer()
    upload(database_url, store, user_id=user_id, diagnosis_id=None, analyzer=analyzer)
    [(contract_id, files)] = analyzer.started
    run(database_url, lambda db: DELETIONS[deletion](db, store, user_id, contract_id))

    ocr = FakeOcrClient(ALL_LINES)
    analyze(database_url, store, contract_id, files, services(ocr=ocr))

    assert ocr.calls == []
    assert list(tmp_path.iterdir()) == []
    assert file_rows(database_url, contract_id) == []


def test_waiting_job_sends_nothing_when_deletion_is_only_requested(database_url, tmp_path):
    # 삭제 요청만 기록되고 자료는 아직 남아 있다(202).
    store = LocalTempFileStore(tmp_path)
    contract_id, files = uploaded(database_url, store)
    execute(
        database_url, "UPDATE contracts SET status = 'canceling' WHERE id = :id", id=contract_id
    )

    ocr = FakeOcrClient(ALL_LINES)
    analyze(database_url, store, contract_id, files, services(ocr=ocr))

    assert ocr.calls == []
    assert list(tmp_path.iterdir()) == []
    assert all(
        (row["blob_key"], row["ocr_started_at"]) == (None, None)
        for row in analysis_files(database_url, contract_id)
    )


@pytest.mark.parametrize("deletion", DELETIONS)
def test_remaining_files_are_not_sent_after_deletion(database_url, tmp_path, deletion):
    store = LocalTempFileStore(tmp_path)
    user_id = add_deletable_user(database_url)
    analyzer = RecordingAnalyzer()
    upload(database_url, store, user_id=user_id, diagnosis_id=None, analyzer=analyzer)
    [(contract_id, files)] = analyzer.started
    assert len(files) == 2

    async def scenario(factory):
        ocr = HookOcrClient(
            lambda: delete_in_new_session(
                factory, lambda db: DELETIONS[deletion](db, store, user_id, contract_id)
            )
        )
        await service.run_analysis(factory, store, services(ocr=ocr), contract_id, files)
        return ocr

    ocr = with_session(database_url, scenario)

    assert ocr_starts(ocr) == 1
    # 보낸 파일의 보관분은 지웠고, 원본도 남지 않는다.
    assert ocr.stored == set()
    assert list(tmp_path.iterdir()) == []


def test_sent_file_keeps_record_and_result_id_until_ocr_deletion(database_url, tmp_path):
    # 파일을 보낸 뒤 결과 ID를 받기 전에 삭제 요청이 왔고, OCR 삭제도 실패한다.
    store = LocalTempFileStore(tmp_path)
    contract_id, files = uploaded(database_url, store)

    async def scenario(factory):
        ocr = HookOcrClient(
            lambda: delete_in_new_session(
                factory, lambda db: service.delete_contract(db, store, OWNER, contract_id)
            ),
            delete_failures=3,
        )
        await service.run_analysis(factory, store, services(ocr=ocr), contract_id, files)
        return ocr

    ocr = with_session(database_url, scenario)

    assert ocr_starts(ocr) == 1
    [row] = analysis_files(database_url, contract_id)
    assert row["ocr_result_id"] == "fake-1"
    assert row["ocr_started_at"] is not None and row["ocr_deleted_at"] is None
    assert contract_state(database_url, contract_id)["status"] == "canceling"
    assert list(tmp_path.iterdir()) == []


async def wait_for_lock_waiters(url, count):
    """이 DB에서 잠금을 기다리는 연결이 `count`개가 될 때까지 기다린다."""
    for _ in range(100):
        [row] = execute(
            url,
            "SELECT count(*) AS n FROM pg_stat_activity "
            "WHERE datname = current_database() AND wait_event_type = 'Lock'",
        )
        if row["n"] >= count:
            return
        await asyncio.sleep(0.05)
    raise AssertionError("잠금 대기가 생기지 않았다")


def test_ocr_start_waits_for_uncommitted_deletion_and_sends_nothing(database_url, tmp_path):
    # 삭제 요청이 먼저 계약 행을 바꿨지만 아직 커밋하지 않았다.
    store = LocalTempFileStore(tmp_path)
    contract_id, files = uploaded(database_url, store)
    ocr = FakeOcrClient(ALL_LINES)
    engine = create_engine(database_url)

    async def scenario(factory):
        with engine.connect() as deletion:
            deletion.execute(
                text("UPDATE contracts SET status = 'canceling' WHERE id = :id"),
                {"id": contract_id},
            )
            job = asyncio.create_task(
                service.run_analysis(factory, store, services(ocr=ocr), contract_id, files)
            )
            try:
                await wait_for_lock_waiters(database_url, 1)
                assert ocr.calls == []
            finally:
                deletion.commit()
                await job

    try:
        with_session(database_url, scenario)
    finally:
        engine.dispose()

    assert ocr.calls == []
    assert list(tmp_path.iterdir()) == []


def test_deletion_waits_for_ocr_start_record_and_keeps_it(database_url, tmp_path):
    # OCR 시작이 먼저 계약을 확인했지만 시작 기록을 아직 커밋하지 못했다.
    store = LocalTempFileStore(tmp_path)
    contract_id, files = uploaded(database_url, store)
    ocr = FakeOcrClient(ALL_LINES, delete_failures=3)
    engine = create_engine(database_url)

    async def scenario(factory):
        with engine.connect() as blocker:
            # 첫 파일 행을 잡아 두어 시작 기록을 계약 확인 뒤에 멈춘다.
            blocker.execute(
                text(
                    "SELECT id FROM contract_files WHERE contract_id = :id "
                    "AND sort_order = 0 FOR UPDATE"
                ),
                {"id": contract_id},
            )
            job = asyncio.create_task(
                service.run_analysis(factory, store, services(ocr=ocr), contract_id, files)
            )
            deletion = None
            try:
                await wait_for_lock_waiters(database_url, 1)
                deletion = asyncio.create_task(
                    delete_in_new_session(
                        factory,
                        lambda db: service.delete_contract(db, store, OWNER, contract_id),
                    )
                )
                # 시작 기록과 삭제 요청이 모두 잠금을 기다린다.
                await wait_for_lock_waiters(database_url, 2)
                assert not deletion.done()
                # 삭제 요청은 시작 기록이 끝나기 전에는 커밋되지 않는다.
                assert contract_state(database_url, contract_id)["status"] == "processing"
            finally:
                blocker.rollback()
                if deletion is not None:
                    await deletion
                await job

    try:
        with_session(database_url, scenario)
    finally:
        engine.dispose()

    assert ocr_starts(ocr) == 1
    [row] = analysis_files(database_url, contract_id)
    assert row["ocr_result_id"] == "fake-1"
    assert row["ocr_deleted_at"] is None


class ChangingStore(LocalTempFileStore):
    """원본을 지우는 동안(파일 상태를 읽은 뒤) `change`를 실행한다."""

    def __init__(self, root, change):
        super().__init__(root)
        self.change = change

    async def delete(self, key):
        self.change(key)
        await super().delete(key)


def test_purge_keeps_file_that_started_ocr_after_it_was_read(database_url, tmp_path):
    def start_ocr(key):
        execute(
            database_url,
            "UPDATE contract_files SET ocr_started_at = now(), ocr_result_id = 'late' "
            "WHERE blob_key = :key",
            key=key,
        )

    store = ChangingStore(tmp_path, start_ocr)
    contract_id, _ = uploaded(database_url, store)

    finished = run(database_url, lambda db: service.delete_contract(db, store, OWNER, contract_id))

    assert finished is False
    assert [row["ocr_result_id"] for row in analysis_files(database_url, contract_id)] == [
        "late",
        "late",
    ]
    assert list(tmp_path.iterdir()) == []


# A32 계약 목록, A33 진단 연결

OTHER_DIAGNOSIS = uuid.UUID("00000000-0000-4000-8000-0000000000b2")
HIDE_DIAGNOSIS = [
    "UPDATE diagnoses SET deletion_requested_at = now() WHERE id = :id",
    "UPDATE diagnoses SET expires_at = now() - interval '1 second' WHERE id = :id",
]


def add_diagnosis(url, diagnosis_id=OTHER_DIAGNOSIS, user_id=OWNER, category="pub_chicken"):
    execute(
        url,
        "INSERT INTO categories (id, name, seoul_codes, sort_order, is_active) "
        "VALUES ('pub_chicken', '호프·치킨', ARRAY['TEST2'], 2, true) ON CONFLICT (id) DO NOTHING",
    )
    execute(
        url,
        "INSERT INTO diagnoses (id, user_id, address, location, dong_code, category_id, "
        "cost_input, survival_result, factors, data_basis, created_at, expires_at) VALUES "
        "(:id, :user_id, '다른 주소', ST_SetSRID(ST_MakePoint(126.965, 37.585), 4326), "
        "'11110515', :category, CAST(:costs AS jsonb), CAST(:survival AS jsonb), '[]'::jsonb, "
        "'{}'::jsonb, now(), now() + interval '30 days')",
        id=diagnosis_id,
        user_id=user_id,
        category=category,
        costs=json.dumps(COSTS),
        survival=json.dumps(SURVIVAL),
    )
    return diagnosis_id


def add_initial_simulation(url):
    execute(
        url,
        "INSERT INTO simulations (id, diagnosis_id, source, inputs, break_even_sales, "
        "assumptions, created_at) VALUES (gen_random_uuid(), :id, 'initial', '{}'::jsonb, 1, "
        "'[]'::jsonb, now())",
        id=DIAGNOSIS,
    )


def link(url, contract_id, diagnosis_id=OTHER_DIAGNOSIS, confirmed=True, user_id=OWNER):
    body = ContractDiagnosisLinkRequest(diagnosis_id=diagnosis_id, same_place_confirmed=confirmed)
    return run(url, lambda db: service.link_diagnosis(db, user_id, contract_id, body))


def link_state(url, contract_id):
    """연결한 진단, 변경 시각, 이 계약의 반영 계산."""
    contract = execute(
        url, "SELECT diagnosis_id, updated_at FROM contracts WHERE id = :id", id=contract_id
    )[0]
    return (
        contract["diagnosis_id"],
        contract["updated_at"],
        [row["id"] for row in contract_simulations(url, contract_id)],
    )


@pytest.mark.parametrize("status", ["needs_review", "confirmed"])
def test_link_unlinked_contract(database_url, status):
    contract_id = add_contract(database_url, status=status, diagnosis_id=None)

    result = link(database_url, contract_id, DIAGNOSIS)

    assert (result.diagnosis_id, result.status, result.application) == (DIAGNOSIS, status, None)
    assert get(database_url, contract_id).diagnosis_id == DIAGNOSIS


@pytest.mark.parametrize(
    ("target", "confirmed"), [(OTHER_DIAGNOSIS, True), (None, None), (None, False)]
)
def test_change_or_unlink_deletes_only_this_contracts_calculations(database_url, target, confirmed):
    # OTHER_DIAGNOSIS는 업종이 다른 진단이다. 업종이 달라도 연결한다.
    add_diagnosis(database_url)
    add_initial_simulation(database_url)
    contract_id = add_contract(database_url, status="confirmed")
    other_contract = add_contract(database_url, status="confirmed")
    add_application(database_url, contract_id)
    add_application(database_url, contract_id)
    kept = add_application(database_url, other_contract)
    before = link_state(database_url, contract_id)

    result = link(database_url, contract_id, target, confirmed)

    assert (result.diagnosis_id, result.application, result.status) == (target, None, "confirmed")
    diagnosis_id, updated_at, simulations = link_state(database_url, contract_id)
    assert (diagnosis_id, simulations) == (target, [])
    assert updated_at > before[1]
    assert get(database_url, contract_id).application is None
    assert get(database_url, other_contract).application.simulation_id == kept
    assert len(execute(database_url, "SELECT id FROM simulations WHERE source = 'initial'")) == 1


def test_same_diagnosis_keeps_application_and_updated_at(database_url):
    contract_id = add_contract(database_url, status="confirmed")
    simulation_id = add_application(database_url, contract_id)
    before = link_state(database_url, contract_id)

    result = link(database_url, contract_id, DIAGNOSIS)

    assert result.application.simulation_id == simulation_id
    assert link_state(database_url, contract_id) == before


def test_unlinking_unlinked_contract_changes_nothing(database_url):
    contract_id = add_contract(database_url, diagnosis_id=None)
    before = link_state(database_url, contract_id)

    assert link(database_url, contract_id, None, None).diagnosis_id is None
    assert link_state(database_url, contract_id) == before


@pytest.mark.parametrize("change", HIDE_DIAGNOSIS)
def test_unlinking_hidden_diagnosis_clears_link_and_calculations(database_url, change):
    # 응답에서는 이미 풀린 것처럼 보여도 저장된 연결과 계산은 해제 요청으로 지운다.
    contract_id = add_contract(database_url, status="confirmed")
    add_application(database_url, contract_id)
    execute(database_url, change, id=DIAGNOSIS)

    result = link(database_url, contract_id, None, None)

    assert (result.diagnosis_id, result.application) == (None, None)
    assert link_state(database_url, contract_id)[::2] == (None, [])


def assert_link_rejected(url, contract_id, expected, **kwargs):
    before = link_state(url, contract_id)

    assert error_of(lambda: link(url, contract_id, **kwargs)) == expected
    assert link_state(url, contract_id) == before


@pytest.mark.parametrize("change", [None, *HIDE_DIAGNOSIS])
def test_link_to_invisible_diagnosis_is_404(database_url, change):
    # change가 None이면 다른 사용자의 진단이다.
    add_diagnosis(database_url, user_id=OTHER if change is None else OWNER)
    if change is not None:
        execute(database_url, change, id=OTHER_DIAGNOSIS)
    contract_id = add_contract(database_url, status="confirmed")
    add_application(database_url, contract_id)

    assert_link_rejected(database_url, contract_id, (404, "not_found"))


def test_link_to_missing_diagnosis_is_404(database_url):
    contract_id = add_contract(database_url)

    assert_link_rejected(database_url, contract_id, (404, "not_found"))


@pytest.mark.parametrize("target", [DIAGNOSIS, OTHER_DIAGNOSIS])
def test_link_without_confirmation_is_422(database_url, target):
    add_diagnosis(database_url)
    contract_id = add_contract(database_url, status="confirmed")
    add_application(database_url, contract_id)

    assert_link_rejected(
        database_url,
        contract_id,
        (422, "same_place_unconfirmed"),
        diagnosis_id=target,
        confirmed=False,
    )


@pytest.mark.parametrize(
    ("status", "code"), [("processing", "contract_processing"), ("failed", "contract_failed")]
)
@pytest.mark.parametrize("target", [OTHER_DIAGNOSIS, None])
def test_unfinished_contract_link_is_409(database_url, status, code, target):
    add_diagnosis(database_url)
    contract_id = add_contract(database_url, status=status)

    assert_link_rejected(database_url, contract_id, (409, code), diagnosis_id=target)


@pytest.mark.parametrize(
    ("status", "user_id", "days"),
    [("canceling", OWNER, 30), ("needs_review", OTHER, 30), ("needs_review", OWNER, -1)],
)
def test_hidden_contract_link_is_404(database_url, status, user_id, days):
    add_diagnosis(database_url)
    contract_id = add_contract(database_url, status=status, user_id=user_id, days=days)

    assert_link_rejected(database_url, contract_id, (404, "not_found"))


def test_apply_follows_the_linked_diagnosis(database_url):
    contract_id = confirmed_contract(database_url, FULL)
    add_diagnosis(database_url)
    apply(database_url, contract_id)

    link(database_url, contract_id, None, None)
    assert error_of(lambda: apply(database_url, contract_id)) == (409, "contract_not_linked")

    link(database_url, contract_id, OTHER_DIAGNOSIS)
    result = apply(database_url, contract_id)

    simulations = contract_simulations(database_url, contract_id)
    assert [(row["id"], row["diagnosis_id"]) for row in simulations] == [
        (result.simulation_id, OTHER_DIAGNOSIS)
    ]


def test_concurrent_apply_and_relink_leave_no_old_calculation(database_url):
    contract_id = confirmed_contract(database_url, FULL)
    add_diagnosis(database_url)
    apply_body = ContractApplyRequest.model_validate(
        {"exit": {"month": 12, "obligation_months": 6}}
    )
    link_body = ContractDiagnosisLinkRequest(
        diagnosis_id=OTHER_DIAGNOSIS, same_place_confirmed=True
    )

    async def main():
        engine = create_async_engine(database_url)
        factory = create_session_factory(engine)

        async def call(function, body):
            async with factory() as db:
                return await function(db, OWNER, contract_id, body)

        try:
            for _ in range(5):
                await asyncio.gather(
                    call(service.apply_contract, apply_body),
                    call(service.link_diagnosis, link_body),
                )
                rows = contract_simulations(database_url, contract_id)
                # 어느 쪽이 먼저여도 남은 계산은 지금 연결한 진단의 것이다.
                assert {row["diagnosis_id"] for row in rows} <= {OTHER_DIAGNOSIS}
                await call(
                    service.link_diagnosis,
                    ContractDiagnosisLinkRequest(diagnosis_id=DIAGNOSIS, same_place_confirmed=True),
                )
        finally:
            await engine.dispose()

    asyncio.run(main())


def list_of(url, user_id=OWNER, limit=20, cursor=None):
    return run(url, lambda db: service.list_contracts(db, user_id, limit, cursor))


def test_list_shows_my_visible_contracts_newest_first(database_url):
    add_diagnosis(database_url, user_id=OTHER)
    linked = add_contract(database_url, status="confirmed")
    unlinked = add_contract(database_url, status="failed", diagnosis_id=None)
    processing = add_contract(database_url, status="processing", diagnosis_id=None)
    add_contract(database_url, status="canceling")
    add_contract(database_url, days=-1)
    add_contract(database_url, user_id=OTHER, diagnosis_id=OTHER_DIAGNOSIS)

    result = list_of(database_url)

    assert [item.id for item in result.items] == [processing, unlinked, linked]
    assert [item.status for item in result.items] == ["processing", "failed", "confirmed"]
    assert [item.diagnosis for item in result.items[:2]] == [None, None]
    assert result.items[2].diagnosis.model_dump() == {
        "id": DIAGNOSIS,
        "address": "예시 주소",
        "category_id": "cafe",
    }
    assert result.next_cursor is None
    # 다른 사용자·canceling·만료 계약은 전체 개수에 들어가지 않는다.
    assert result.total == 3


@pytest.mark.parametrize("change", HIDE_DIAGNOSIS)
def test_list_hides_invisible_diagnosis_but_keeps_contract(database_url, change):
    contract_id = add_contract(database_url)
    execute(database_url, change, id=DIAGNOSIS)

    items = list_of(database_url).items

    assert [(item.id, item.diagnosis) for item in items] == [(contract_id, None)]


def test_empty_list(database_url):
    assert list_of(database_url).model_dump() == {"items": [], "next_cursor": None, "total": 0}


@pytest.mark.parametrize("limit", [1, 2, 5, 20])
def test_list_pages_without_gaps_when_created_at_ties(database_url, limit):
    ids = [add_contract(database_url, diagnosis_id=None) for _ in range(5)]
    # 3개는 생성 시각이 같다. 같으면 id 내림차순이다.
    execute(
        database_url,
        "UPDATE contracts SET created_at = date_trunc('day', now()) - interval '1 day' "
        "WHERE id = ANY(:ids)",
        ids=ids[:3],
    )
    expected = [*reversed(ids[3:]), *sorted(ids[:3], reverse=True)]

    seen, cursor, sizes = [], None, []
    while True:
        page = list_of(database_url, limit=limit, cursor=cursor)
        # 쪽과 관계없이 전체 개수가 같다.
        assert page.total == 5
        seen += [item.id for item in page.items]
        sizes.append(len(page.items))
        cursor = page.next_cursor
        if cursor is None:
            break

    assert seen == expected
    # 마지막 쪽이 꽉 차도 빈 쪽을 하나 더 만들지 않는다.
    assert sizes == [min(limit, 5 - start) for start in range(0, 5, limit)]


# 법령 확인 (SCRUM-237). 검색·임베딩·LLM은 가짜라 실제 검색 품질을 확인한 것이 아니다.

# R02가 찾는 3번 줄 뒤에 R01–R08 밖의 가짜 조항을 둔다.
LAW_LINES = (*LINES, "임대인은 언제든지 점포에 들어올 수 있다", "임차인은 간판을 달 수 없다")


def law_article(number: str) -> LawArticle:
    # 규칙 주제(law_scope.csv)의 조문이어야 판정의 근거로 쓴다
    return LawArticle(
        law_name="상가건물 임대차보호법",
        article_no=number,
        title=f"예시 제목 {number}",
        text="예시 조문",
        effective_date="2025-01-01",
        source_url=f"https://law.example.test/{number}",
        checked_on="2026-12-01",
    )


def law_services(items, *, search_error=None):
    """services()에 특약 판정을 더한다. items는 판정 LLM의 가짜 응답이다."""
    base = fake_llm()

    def answer(system, user):
        if system == clause_judge.SYSTEM_PROMPT:
            return json.dumps({"items": items})
        return base.answer(system, user)

    llm = FakeLlmClient(answer)
    hits = [LawHit(law_article(number), 1.0) for number in ("10", "19의2")]
    searcher = FakeLawSearcher(
        {"원상복구": hits[:1], "들어올": hits, "간판": hits[1:]}, error=search_error
    )
    return service.AnalysisServices(
        ocr=FakeOcrClient((OcrPage(1, LAW_LINES, 0.99),)),
        detector=FakeDetector(),
        llm=llm,
        laws=law_review.LawServices(embedder=FakeEmbedder(), searcher=searcher, llm=llm),
    )


def analyzed_detail(url, tmp_path, used):
    store = LocalTempFileStore(tmp_path)
    contract_id, files = uploaded(url, store)
    analyze(url, store, contract_id, files, used)
    return contract_id, get(url, contract_id)


def test_judgments_save_rule_and_law_judgments(database_url, tmp_path, caplog):
    items = [
        # 4번 줄: 후보 조문 둘을 인용해 확인 필요가 된다. A1=10조, A2=19의2
        # 문제가 되는 구절을 짚어야 낸다(SCRUM-371). 구절이 없는 LLM 단독 판정은 괜찮음이 된다
        {
            "page": 1,
            "line": 4,
            "type": "stricter_than_law",
            "laws": ["A1", "A2"],
            "phrase": "언제든지 점포에 들어올 수",
        },
        # 5번 줄의 후보는 A2뿐이라 A1 인용은 인정하지 않는다.
        {"page": 1, "line": 5, "type": "added_burden", "laws": ["A1"]},
        # 3번 줄은 R02가 찾았다. 10조는 R02의 주제가 아니라 근거로 붙이지 않는다.
        {"page": 1, "line": 3, "type": "unclear_scope", "laws": ["A1"]},
    ]

    contract_id, detail = analyzed_detail(database_url, tmp_path, law_services(items))

    assert detail.status == "needs_review"
    assert [f.rule_id for f in detail.findings] == ["R02"]
    assert detail.law_check is None  # 옛 추가 확인 항목은 더 만들지 않는다
    assert detail.judgments.status == "ok"
    # 시험은 사진 두 장(두 쪽)을 올리고 가짜 OCR 은 두 쪽에 같은 글을 준다. 판정은 쪽·줄 순서다
    page_one = [j for j in detail.judgments.items if j.page_no == 1]
    page_two = [j for j in detail.judgments.items if j.page_no == 2]
    by_line = {j.evidence_text: j for j in page_one}
    assert list(by_line) == list(LAW_LINES[1:])  # 표제 줄은 판정하지 않는다
    assert [(j.verdict, j.rule_id) for j in page_one] == [
        ("ok", None),
        ("caution", "R02"),
        ("check", None),
        ("ok", None),
    ]
    assert [j.verdict for j in page_two] == ["ok"] * 4  # 두 번째 쪽은 판정 대상 줄이 모두 괜찮음
    rule = by_line[LAW_LINES[2]]
    assert (rule.severity, rule.laws) == ("high", [])
    check = by_line[LAW_LINES[3]]
    assert [law.article_no for law in check.laws] == ["10", "19의2"]
    assert check.laws[0].effective_on.isoformat() == "2025-01-01"
    # 규칙 주제 조문의 쉬운 설명은 팀이 쓴 자료에서 붙는다(10조: 계약갱신 요구)
    assert check.laws[0].plain and "갱신" in check.laws[0].plain
    assert check.phrase == "언제든지 점포에 들어올 수"
    assert check.reason.startswith("상가건물 임대차보호법 제10조보다")
    ok = by_line[LAW_LINES[4]]
    assert (ok.reason, ok.check_points, ok.question, ok.laws) == ("", [], "", [])
    for secret in LAW_LINES[1:]:
        assert secret not in caplog.text

    execute(database_url, "DELETE FROM contract_files WHERE contract_id = :id", id=contract_id)
    execute(database_url, "DELETE FROM contracts WHERE id = :id", id=contract_id)
    assert execute(database_url, "SELECT id FROM contracts WHERE id = :id", id=contract_id) == []


def test_judgments_failed_search_keeps_rule_judgments(database_url, tmp_path):
    used = law_services([], search_error=ConnectionError("가짜 검색 실패"))

    _, detail = analyzed_detail(database_url, tmp_path, used)

    # 검색에 실패해도 R01–R08 결과로 분석은 성공한다.
    assert (detail.status, detail.error_code) == ("needs_review", None)
    assert [f.rule_id for f in detail.findings] == ["R02"]
    assert detail.judgments.status == "failed"
    assert [(j.verdict, j.rule_id, j.laws) for j in detail.judgments.items] == [
        ("caution", "R02", [])
    ]


def test_analysis_without_law_search_has_no_judgments(database_url, tmp_path):
    _, detail = analyzed_detail(database_url, tmp_path, services())

    assert (detail.status, detail.judgments, detail.law_check) == ("needs_review", None, None)


@pytest.mark.parametrize("status", ["processing", "failed", "needs_review"])
def test_contract_without_saved_judgments_returns_null(database_url, status):
    # needs_review는 특약 판정이 생기기 전에 분석한 계약이다.
    contract_id = add_contract(database_url, status=status)

    assert get(database_url, contract_id).judgments is None


# --- 멈춘 분석과 남은 원본·OCR 보관분 정리 (SCRUM-144) ---


def age(url, contract_id, minutes):
    """계약이 마지막으로 갱신된 지 `minutes`분이 지난 것으로 만든다."""
    execute(
        url,
        "UPDATE contracts SET updated_at = now() - make_interval(mins => :minutes) WHERE id = :id",
        id=contract_id,
        minutes=minutes,
    )


def mark_ocr_sent(url, contract_id, ocr, result_id=None, hours_ago=0):
    """파일을 OCR에 보냈고(결과 ID를 받았으면 서비스에 보관분이 있다)는 상태로 만든다."""
    if result_id is not None:
        ocr.stored.add(result_id)
    execute(
        url,
        "UPDATE contract_files SET ocr_result_id = :result_id, "
        "ocr_started_at = now() - make_interval(hours => :hours) WHERE contract_id = :id "
        "AND sort_order = 0",
        id=contract_id,
        result_id=result_id,
        hours=hours_ago,
    )


def run_job(url, store, ocr=None):
    async def main():
        engine = create_async_engine(url)
        try:
            return await run_cleanup(create_session_factory(engine), store, ocr=ocr)
        finally:
            await engine.dispose()

    report = asyncio.run(main())
    assert report.failed == []
    return report


@pytest.mark.parametrize(
    ("minutes", "status", "error_code"), [(9, "processing", None), (11, "failed", "timeout")]
)
def test_reading_a_contract_fails_it_only_after_ten_minutes(
    database_url, minutes, status, error_code
):
    contract_id = add_contract(database_url, status="processing")
    age(database_url, contract_id, minutes)

    detail = get(database_url, contract_id)

    assert (detail.status, detail.error_code) == (status, error_code)
    assert detail.step is None if status == "failed" else detail.step == "ocr"
    state = contract_state(database_url, contract_id)
    assert (state["status"], state["error_code"]) == (status, error_code)


def test_reading_does_not_fail_other_users_or_finished_contracts(database_url):
    other = add_contract(database_url, status="processing", user_id=OTHER, diagnosis_id=None)
    age(database_url, other, 30)
    done = add_contract(database_url, status="needs_review")
    age(database_url, done, 30)

    assert error_of(lambda: get(database_url, other)) == (404, "not_found")
    assert get(database_url, done).status == "needs_review"
    assert contract_state(database_url, other)["status"] == "processing"


def test_failing_a_stuck_contract_lets_the_user_upload_again(database_url, tmp_path):
    contract_id = add_contract(database_url, status="processing")
    age(database_url, contract_id, 11)

    run_job(database_url, LocalTempFileStore(tmp_path))

    accepted = upload(database_url, LocalTempFileStore(tmp_path), diagnosis_id=None)
    assert accepted.status == "processing"


def test_job_fails_stuck_contract_and_deletes_originals_and_ocr(database_url, tmp_path):
    # 분석하던 컨테이너가 죽어 원본과 OCR 보관분이 남은 계약이다.
    store = LocalTempFileStore(tmp_path)
    contract_id, _ = uploaded(database_url, store)
    ocr = FakeOcrClient()
    mark_ocr_sent(database_url, contract_id, ocr, result_id="fake-1")
    age(database_url, contract_id, 11)
    fresh = add_contract(database_url, status="processing", user_id=OTHER, diagnosis_id=None)
    age(database_url, fresh, 9)

    report = run_job(database_url, store, ocr)

    state = contract_state(database_url, contract_id)
    assert (state["status"], state["step"], state["error_code"]) == ("failed", None, "timeout")
    assert state["original_deleted_at"] is not None
    assert list(tmp_path.iterdir()) == []
    assert ocr.stored == set()
    for row in analysis_files(database_url, contract_id):
        assert row["blob_key"] is None and row["blob_deleted_at"] is not None
    [first, _] = analysis_files(database_url, contract_id)
    assert first["ocr_result_id"] is None and first["ocr_deleted_at"] is not None
    assert report.counts["contracts_failed_stuck"] == 1
    # 10분이 안 된 다른 사용자의 계약은 그대로다.
    assert contract_state(database_url, fresh)["status"] == "processing"


def test_job_retries_blob_and_ocr_deletion_until_they_succeed(database_url, tmp_path):
    store = LocalTempFileStore(tmp_path)
    contract_id, _ = uploaded(database_url, store)
    ocr = FakeOcrClient(delete_failures=1)
    mark_ocr_sent(database_url, contract_id, ocr, result_id="fake-1")
    age(database_url, contract_id, 11)

    class BrokenStore(LocalTempFileStore):
        async def _remove(self, key):
            raise OSError("blob unavailable")

    run_job(database_url, BrokenStore(tmp_path), ocr)

    # 둘 다 지우지 못했으므로 계속 남고 삭제 시각도 기록하지 않는다.
    state = contract_state(database_url, contract_id)
    assert (state["status"], state["original_deleted_at"]) == ("failed", None)
    assert any(row["blob_key"] for row in analysis_files(database_url, contract_id))
    [first, _] = analysis_files(database_url, contract_id)
    assert first["ocr_result_id"] == "fake-1"

    # 다음 실행이 이어서 지운다.
    run_job(database_url, store, ocr)

    assert contract_state(database_url, contract_id)["original_deleted_at"] is not None
    assert list(tmp_path.iterdir()) == []
    assert ocr.stored == set()


def test_job_without_ocr_client_keeps_the_ocr_copy_but_still_deletes_originals(
    database_url, tmp_path
):
    store = LocalTempFileStore(tmp_path)
    contract_id, _ = uploaded(database_url, store)
    ocr = FakeOcrClient()
    mark_ocr_sent(database_url, contract_id, ocr, result_id="fake-1")
    age(database_url, contract_id, 11)

    report = run_job(database_url, store, None)

    assert report.counts["ocr_leftovers_skipped"] == 1
    assert list(tmp_path.iterdir()) == []
    # OCR 보관분이 남았으므로 삭제 완료로 기록하지 않는다.
    assert contract_state(database_url, contract_id)["original_deleted_at"] is None
    assert ocr.stored == {"fake-1"}


@pytest.mark.parametrize(
    ("hours", "recorded"),
    [(23, False), (25, True)],
)
def test_ocr_without_result_id_is_recorded_only_after_24_hours(
    database_url, tmp_path, hours, recorded
):
    # OCR 요청의 응답을 받지 못해 결과 ID가 없다. 서비스의 24시간 자동 삭제만 남는다.
    store = LocalTempFileStore(tmp_path)
    contract_id, _ = uploaded(database_url, store)
    mark_ocr_sent(database_url, contract_id, FakeOcrClient(), result_id=None, hours_ago=hours)
    age(database_url, contract_id, 11)

    run_job(database_url, store, FakeOcrClient())

    assert (
        contract_state(database_url, contract_id)["original_deleted_at"] is not None
    ) == recorded
    assert list(tmp_path.iterdir()) == []


def test_canceling_contract_with_ocr_copy_is_purged_with_ocr_client(database_url, tmp_path):
    store = LocalTempFileStore(tmp_path)
    contract_id, _ = uploaded(database_url, store)
    ocr = FakeOcrClient()
    mark_ocr_sent(database_url, contract_id, ocr, result_id="fake-1")
    execute(
        database_url, "UPDATE contracts SET status = 'canceling' WHERE id = :id", id=contract_id
    )

    run_job(database_url, store, None)
    # OCR 클라이언트가 없으면 보관분을 지울 수 없어 계약이 남는다.
    assert contract_state(database_url, contract_id)["status"] == "canceling"

    run_job(database_url, store, ocr)

    assert execute(database_url, "SELECT 1 FROM contracts WHERE id = :id", id=contract_id) == []
    assert ocr.stored == set()
    assert list(tmp_path.iterdir()) == []


def test_processing_contract_ocr_copy_is_left_to_its_analysis(database_url, tmp_path):
    # 아직 10분이 안 된 처리 중 계약의 OCR은 분석 작업이 쓰는 중이라 정리 작업이 지우지 않는다.
    store = LocalTempFileStore(tmp_path)
    contract_id, _ = uploaded(database_url, store)
    ocr = FakeOcrClient()
    mark_ocr_sent(database_url, contract_id, ocr, result_id="fake-1")

    run_job(database_url, store, ocr)

    assert ocr.calls == []
    assert contract_state(database_url, contract_id)["status"] == "processing"
    assert list(tmp_path.iterdir()) != []


def test_killed_analysis_is_failed_and_cleaned_after_ten_minutes(database_url, tmp_path):
    # 컨테이너 종료로 분석 작업이 OCR 결과를 기다리다 취소되고 끝내 상태를 저장하지 못한다.
    store = LocalTempFileStore(tmp_path)
    contract_id, files = uploaded(database_url, store)
    ocr = FakeOcrClient(hang=True)

    async def scenario(factory):
        task = asyncio.create_task(
            service.run_analysis(factory, store, services(ocr=ocr), contract_id, files)
        )
        await ocr.waiting.wait()
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)

    with_session(database_url, scenario)

    # 아직 실패 처리 전이고, 서비스에 보낸 파일의 보관분은 취소돼도 삭제를 시도한다.
    assert contract_state(database_url, contract_id)["status"] == "processing"
    age(database_url, contract_id, 11)

    run_job(database_url, store, ocr)

    state = contract_state(database_url, contract_id)
    assert (state["status"], state["error_code"]) == ("failed", "timeout")
    assert state["original_deleted_at"] is not None
    assert list(tmp_path.iterdir()) == []
    assert ocr.stored == set()


# A41 계약서 직접 작성 (SCRUM-340)


def create_manual(url, terms: dict, diagnosis_id=None, user_id=OWNER):
    body = ContractManualCreateRequest.model_validate(
        {
            "terms": [{"term_key": k, "confirmed_value": v} for k, v in terms.items()],
            "diagnosis_id": diagnosis_id,
        }
    )
    return run(url, lambda db: service.create_manual_contract(db, user_id, body))


def manual_rows(url):
    return execute(
        url,
        "SELECT id, user_id, diagnosis_id, status, source, step, page_count, consent_version, "
        "consented_at, original_deleted_at = created_at AS deleted_at_creation, "
        "expires_at - created_at AS kept FROM contracts WHERE source = 'manual'",
    )


def test_manual_contract_is_confirmed_without_original_or_analysis(database_url):
    detail = create_manual(database_url, {**FULL, "deposit": 30_000_000, "monthly_rent": 2_700_000})

    assert (detail.status, detail.source, detail.step) == ("confirmed", "manual", None)
    assert detail.original_deleted is True
    assert (detail.findings, detail.law_check, detail.judgments) == ([], None, None)
    assert (detail.diagnosis_id, detail.application, detail.error_code) == (None, None, None)
    assert [t.term_key for t in detail.terms] == TERM_KEYS
    assert all(t.extracted_value is None and t.evidence_text is None for t in detail.terms)
    [row] = manual_rows(database_url)
    assert row["id"] == detail.id
    assert (row["user_id"], row["status"], row["source"]) == (OWNER, "confirmed", "manual")
    assert (row["page_count"], row["consent_version"], row["consented_at"]) == (None, None, None)
    assert row["deleted_at_creation"] is True
    assert row["kept"].days == 30
    values = confirmed_values(database_url, detail.id)
    assert values["monthly_rent"] == (2_700_000, True)
    assert values["deposit"] == (30_000_000, True)
    assert values["start_date"] == ("2026-12-01", True)
    # 입력하지 않은 조건은 JSON null이 아니라 SQL NULL이다.
    assert values["management_fee"] == (None, False)
    [missing] = execute(
        database_url,
        "SELECT confirmed_value IS NULL AS sql_null FROM contract_terms "
        "WHERE contract_id = :id AND term_key = 'management_fee'",
        id=detail.id,
    )
    assert missing["sql_null"] is True


def test_manual_contract_appears_in_detail_and_list(database_url):
    uploaded_id = add_contract(database_url)
    detail = create_manual(database_url, FULL, diagnosis_id=DIAGNOSIS)

    assert detail.diagnosis_id == DIAGNOSIS
    assert get(database_url, detail.id) == detail
    listed = run(database_url, lambda db: service.list_contracts(db, OWNER, 20, None))
    sources = {item.id: item.source for item in listed.items}
    assert sources == {detail.id: "manual", uploaded_id: "upload"}
    assert next(i for i in listed.items if i.id == detail.id).diagnosis.id == DIAGNOSIS


def test_null_value_is_treated_as_not_entered(database_url):
    detail = create_manual(database_url, {**FULL, "deposit": None})

    assert confirmed_values(database_url, detail.id)["deposit"] == (None, False)


@pytest.mark.parametrize(
    ("terms", "code"),
    [
        ({**FULL, "deposit": -1}, "invalid_term"),
        ({**FULL, "monthly_rent": 0}, "invalid_term"),
        ({**FULL, "start_date": "2028-11-30"}, "invalid_term"),
        ({**FULL, "end_date": "2026/12/01"}, "invalid_term"),
        ({**FULL, "rent_vat_included": "yes"}, "invalid_term"),
        ({"monthly_rent": 2_700_000, "start_date": "2026-12-01"}, "terms_incomplete"),
        ({**FULL, "monthly_rent": None}, "terms_incomplete"),
        ({}, "terms_incomplete"),
    ],
)
def test_rejected_manual_contract_saves_nothing(database_url, terms, code):
    assert error_of(lambda: create_manual(database_url, terms)) == (422, code)
    assert manual_rows(database_url) == []


@pytest.mark.parametrize(
    "change",
    [
        "UPDATE diagnoses SET user_id = :other",
        "UPDATE diagnoses SET deletion_requested_at = now()",
        "UPDATE diagnoses SET expires_at = now() - interval '1 second'",
    ],
)
def test_manual_contract_with_hidden_diagnosis_is_404(database_url, change):
    execute(database_url, change, **({"other": OTHER} if ":other" in change else {}))

    assert error_of(lambda: create_manual(database_url, FULL, diagnosis_id=DIAGNOSIS)) == (
        404,
        "not_found",
    )
    assert error_of(lambda: create_manual(database_url, FULL, diagnosis_id=uuid.uuid4()))[0] == 404
    assert manual_rows(database_url) == []


def test_processing_upload_does_not_block_manual_contract(database_url):
    add_contract(database_url, status="processing")

    assert create_manual(database_url, FULL).status == "confirmed"
    assert {r["status"] for r in execute(database_url, "SELECT status FROM contracts")} == {
        "processing",
        "confirmed",
    }


def test_manual_contract_is_hidden_from_other_users(database_url):
    detail = create_manual(database_url, FULL)

    assert error_of(lambda: get(database_url, detail.id, user_id=OTHER))[0] == 404
    listed = run(database_url, lambda db: service.list_contracts(db, OTHER, 20, None))
    assert listed.items == []


def test_manual_contract_can_be_edited_and_applied(database_url):
    execute(
        database_url,
        "UPDATE diagnoses SET cost_input = CAST(:costs AS jsonb), "
        "survival_result = CAST(:survival AS jsonb)",
        costs=json.dumps(COSTS),
        survival=json.dumps(SURVIVAL),
    )
    detail = create_manual(database_url, FULL, diagnosis_id=DIAGNOSIS)

    result = apply(database_url, detail.id)

    assert result.after.monthly_rent == 2_700_000
    assert get(database_url, detail.id).application == result
    # A17로 고치면 업로드 계약처럼 반영 계산을 지운다.
    edited = update(database_url, detail.id, {"deposit": 35_000_000}, complete=True)
    assert (edited.status, edited.source, edited.application) == ("confirmed", "manual", None)


def test_manual_contract_is_deleted_like_uploaded_one(database_url, tmp_path):
    store = LocalTempFileStore(tmp_path)
    detail = create_manual(database_url, FULL)

    finished = run(database_url, lambda db: service.delete_contract(db, store, OWNER, detail.id))

    assert finished is True
    assert error_of(lambda: get(database_url, detail.id))[0] == 404
    assert execute(database_url, "SELECT 1 FROM contracts WHERE id = :id", id=detail.id) == []


def test_expired_manual_contract_is_cleaned_up(database_url, tmp_path):
    store = LocalTempFileStore(tmp_path)
    detail = create_manual(database_url, FULL)

    run(database_url, lambda db: expire_and_clean(db, store, detail.id))

    assert execute(database_url, "SELECT 1 FROM contracts WHERE id = :id", id=detail.id) == []


def test_database_rejects_manual_contract_with_pages_or_upload_without_consent(database_url):
    with pytest.raises(Exception, match="ck_contracts_source_fields"):
        execute(
            database_url,
            "INSERT INTO contracts (id, user_id, status, source, page_count, original_deleted_at, "
            "created_at, updated_at, expires_at) VALUES (gen_random_uuid(), :user_id, "
            "'confirmed', 'manual', 1, now(), now(), now(), now() + interval '30 days')",
            user_id=OWNER,
        )
    with pytest.raises(Exception, match="ck_contracts_source_fields"):
        execute(
            database_url,
            "INSERT INTO contracts (id, user_id, status, page_count, created_at, updated_at, "
            "expires_at) VALUES (gen_random_uuid(), :user_id, 'processing', 1, now(), now(), "
            "now() + interval '30 days')",
            user_id=OWNER,
        )


# 읽지 못한 특약 직접 추가·삭제 (A47·A48, SCRUM-381)
def clause_body(text="보증금은 반환하지 않는다", page_no=None):
    return ContractClauseCreateRequest.model_validate({"text": text, "page_no": page_no})


def add_clause(url, contract_id, body, user_id=OWNER):
    return run(url, lambda db: service.add_clause(db, user_id, contract_id, body))


def delete_clause(url, contract_id, clause_id, user_id=OWNER):
    return run(url, lambda db: service.delete_clause(db, user_id, contract_id, clause_id))


def test_user_clause_is_added_at_the_end_and_deleted(database_url, tmp_path):
    contract_id, before = analyzed_detail(database_url, tmp_path, law_services([]))
    read = [j for j in before.judgments.items]

    added = add_clause(database_url, contract_id, clause_body(page_no=2))
    again = add_clause(database_url, contract_id, clause_body("원상복구는 임차인이 한다"))

    assert [j.source for j in added.judgments.items] == ["ocr"] * len(read) + ["user"]
    assert [j.source for j in again.judgments.items] == ["ocr"] * len(read) + ["user", "user"]
    first, second = again.judgments.items[-2:]
    assert (first.verdict, first.page_no, first.evidence_text) == (
        "check",
        2,
        "보증금은 반환하지 않는다",
    )
    assert (second.page_no, second.rule_id, second.laws) == (0, None, [])
    # 다시 읽어도 같다(저장됐다). 읽은 판정은 바뀌지 않는다
    saved = get(database_url, contract_id)
    assert [j.id for j in saved.judgments.items[: len(read)]] == [j.id for j in read]
    assert [j.id for j in saved.judgments.items[-2:]] == [first.id, second.id]

    after = delete_clause(database_url, contract_id, first.id)

    assert [j.id for j in after.judgments.items[-1:]] == [second.id]
    assert len(after.judgments.items) == len(read) + 1


def test_read_clause_and_unknown_clause_cannot_be_deleted(database_url, tmp_path):
    contract_id, before = analyzed_detail(database_url, tmp_path, law_services([]))
    read_id = before.judgments.items[0].id

    for target in (read_id, uuid.uuid4()):
        with pytest.raises(AppError) as error:
            delete_clause(database_url, contract_id, target)
        assert (error.value.status, error.value.code) == (404, "not_found")
    assert len(get(database_url, contract_id).judgments.items) == len(before.judgments.items)


def test_clause_is_limited_per_contract(database_url, tmp_path):
    contract_id, _ = analyzed_detail(database_url, tmp_path, law_services([]))
    for number in range(service.MAX_USER_CLAUSES):
        add_clause(database_url, contract_id, clause_body(f"특약 {number}"))

    with pytest.raises(AppError) as error:
        add_clause(database_url, contract_id, clause_body("하나 더"))

    assert (error.value.status, error.value.code) == (409, "clause_limit")


def test_page_beyond_the_uploaded_pages_is_rejected(database_url, tmp_path):
    contract_id, _ = analyzed_detail(database_url, tmp_path, law_services([]))

    with pytest.raises(AppError) as error:
        add_clause(database_url, contract_id, clause_body(page_no=3))  # 시험은 두 쪽을 올린다

    assert (error.value.status, error.value.code) == (422, "validation_error")


def test_other_users_contract_is_not_found_for_clauses(database_url, tmp_path):
    contract_id, _ = analyzed_detail(database_url, tmp_path, law_services([]))

    with pytest.raises(AppError) as error:
        add_clause(database_url, contract_id, clause_body(), user_id=OTHER)

    assert (error.value.status, error.value.code) == (404, "not_found")


def test_manual_contract_has_no_clause_list(database_url):
    detail = create_manual(database_url, FULL)

    with pytest.raises(AppError) as error:
        add_clause(database_url, detail.id, clause_body())

    assert (error.value.status, error.value.code) == (409, "judgments_unavailable")


def test_list_total_is_correct_past_the_last_page_and_costs_one_statement(database_url):
    # SCRUM-396: 전체 개수를 목록과 같은 문장으로 읽는다. 마지막 쪽을 지난 빈 쪽도 개수가 맞다.
    ids = [add_contract(database_url, diagnosis_id=None) for _ in range(3)]
    execute(database_url, "UPDATE contracts SET created_at = '2026-11-30T00:00:00Z'")
    cursor = encode_cursor(datetime(2026, 11, 29, tzinfo=UTC), min(ids))

    past_end = list_of(database_url, cursor=cursor)

    assert (past_end.items, past_end.next_cursor, past_end.total) == ([], None, 3)

    statements = []

    async def count_statements(db):
        sync_engine = db.bind.sync_engine
        listener = lambda *args: statements.append(args[2])  # noqa: E731
        event.listen(sync_engine, "before_cursor_execute", listener)
        try:
            return await service.list_contracts(db, OWNER, 20, None)
        finally:
            event.remove(sync_engine, "before_cursor_execute", listener)

    page = run(database_url, count_statements)

    assert page.total == 3
    assert len(statements) == 1
