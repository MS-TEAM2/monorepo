"""특약 직접 추가·삭제(A47·A48)의 입력 검사와 상태 규칙 (SCRUM-381). DB는 test_contract_db."""

import uuid
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.contracts import service
from app.contracts.schemas import ContractClauseCreateRequest, ContractJudgment
from app.deps import LoginUser, get_db, get_login_user
from app.errors import AppError
from app.main import app

ID = "00000000-0000-4000-8000-000000000004"
CLAUSE_ID = "00000000-0000-4000-8000-000000000009"
CLAUSES = f"/api/v1/contracts/{ID}/clauses"
CLAUSE = f"{CLAUSES}/{CLAUSE_ID}"
AUTH = {"Authorization": "Bearer any"}


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def signed_in():
    async def fake_db():
        yield object()

    app.dependency_overrides[get_db] = fake_db
    app.dependency_overrides[get_login_user] = lambda: LoginUser(uuid.uuid4(), uuid.uuid4(), True)
    yield
    app.dependency_overrides.clear()


@pytest.fixture
def reached(monkeypatch):
    calls: list[str] = []

    def stub(name):
        async def fake(*args):
            calls.append(name)
            raise AppError(503, "service_unavailable", "가짜 서비스")

        return fake

    for name in ("add_clause", "delete_clause"):
        monkeypatch.setattr(service, name, stub(name))
    return calls


def request_with(**fields) -> ContractClauseCreateRequest:
    return ContractClauseCreateRequest.model_validate(
        {"text": "보증금은 반환하지 않는다", **fields}
    )


class TestRequest:
    def test_text_is_trimmed(self):
        assert (
            request_with(text="  원상복구는 임차인이 한다  \n").text == "원상복구는 임차인이 한다"
        )

    @pytest.mark.parametrize("text", ["", "   ", "\n\t", "가" * 501])
    def test_empty_or_too_long_text_is_rejected(self, text):
        with pytest.raises(ValidationError):
            request_with(text=text)

    def test_five_hundred_characters_are_allowed(self):
        assert len(request_with(text="가" * 500).text) == 500

    @pytest.mark.parametrize("page_no", [0, -1, 11])
    def test_page_outside_one_to_ten_is_rejected(self, page_no):
        with pytest.raises(ValidationError):
            request_with(page_no=page_no)

    def test_page_is_optional(self):
        assert request_with().page_no is None
        assert request_with(page_no=3).page_no == 3


def contract(status="needs_review", judgments=None, page_count=2):
    return SimpleNamespace(status=status, judgments=judgments, page_count=page_count)


class TestTarget:
    def test_processing_and_failed_contracts_are_refused_in_that_order(self):
        with pytest.raises(AppError) as processing:
            service.check_clause_target(contract("processing"))
        with pytest.raises(AppError) as failed:
            service.check_clause_target(contract("failed"))

        assert (processing.value.status, processing.value.code) == (409, "contract_processing")
        assert (failed.value.status, failed.value.code) == (409, "contract_failed")

    @pytest.mark.parametrize("status", ["needs_review", "confirmed"])
    def test_contract_without_judgments_has_no_clause_list(self, status):
        with pytest.raises(AppError) as error:
            service.check_clause_target(contract(status, judgments=None))

        assert (error.value.status, error.value.code) == (409, "judgments_unavailable")

    @pytest.mark.parametrize("status", ["needs_review", "confirmed"])
    def test_analyzed_contract_returns_a_copy_of_saved_judgments(self, status):
        saved = {"status": "ok", "items": []}

        target = service.check_clause_target(contract(status, saved))

        assert target == saved
        target["items"] = [1]
        assert saved["items"] == []  # 저장된 값을 직접 고치지 않는다


class TestNewClause:
    def test_fits_the_judgment_response_and_marks_the_user_source(self):
        item = service.new_user_clause(request_with(page_no=2), number=0)

        judgment = ContractJudgment.model_validate(
            {k: v for k, v in item.items() if k != "line_no"}
        )

        assert (judgment.source, judgment.verdict, judgment.page_no) == ("user", "check", 2)
        assert judgment.evidence_text == "보증금은 반환하지 않는다"
        assert (judgment.rule_id, judgment.severity, judgment.phrase, judgment.laws) == (
            None,
            None,
            None,
            [],
        )
        assert judgment.reason == service.USER_CLAUSE_REASON
        assert judgment.question == service.USER_CLAUSE_QUESTION
        uuid.UUID(str(judgment.id))

    def test_page_is_zero_when_not_given_and_lines_follow_the_read_ones(self):
        first = service.new_user_clause(request_with(), number=0)
        second = service.new_user_clause(request_with(), number=1)

        assert first["page_no"] == 0
        assert first["line_no"] < second["line_no"]
        assert first["line_no"] > 1_000  # 읽은 줄 번호보다 뒤다
        assert first["id"] != second["id"]

    def test_old_saved_judgments_without_source_read_as_ocr(self):
        saved = {
            "status": "ok",
            "items": [
                {
                    "id": CLAUSE_ID,
                    "page_no": 1,
                    "line_no": 3,
                    "evidence_text": "임차인은 권리금을 주장하지 않는다",
                    "verdict": "ok",
                    "rule_id": None,
                    "severity": None,
                    "reason": "",
                    "check_points": [],
                    "question": "",
                    "laws": [],
                }
            ],
        }

        judgments = service._judgments(SimpleNamespace(judgments=saved))

        assert judgments is not None
        assert [(j.source, j.phrase) for j in judgments.items] == [("ocr", None)]


class TestRoutes:
    def test_add_reaches_the_service_with_a_valid_body(self, client, signed_in, reached):
        response = client.post(CLAUSES, headers=AUTH, json={"text": "보증금은 반환하지 않는다"})

        assert response.status_code == 503
        assert reached == ["add_clause"]

    @pytest.mark.parametrize(
        "body",
        [{}, {"text": ""}, {"text": "   "}, {"text": "가" * 501}, {"text": "특약", "page_no": 0}],
    )
    def test_add_rejects_invalid_bodies_before_the_service(self, client, signed_in, reached, body):
        response = client.post(CLAUSES, headers=AUTH, json=body)

        assert response.status_code == 422
        assert response.json()["code"] == "validation_error"
        assert reached == []

    def test_delete_reaches_the_service(self, client, signed_in, reached):
        assert client.delete(CLAUSE, headers=AUTH).status_code == 503
        assert reached == ["delete_clause"]

    def test_delete_rejects_a_malformed_clause_id(self, client, signed_in, reached):
        response = client.delete(f"{CLAUSES}/not-a-uuid", headers=AUTH)

        assert response.status_code == 422
        assert reached == []
