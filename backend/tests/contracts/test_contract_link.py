"""계약 진단 연결(A33)의 판정 순서. DB 없이 가짜 세션으로 확인한다.

실제 쿼리와 저장은 test_contract_db.py가 확인한다.
"""

import asyncio
import uuid

import pytest

from app.contracts import service
from app.contracts.schemas import ContractDiagnosisLinkRequest
from app.errors import AppError

DIAGNOSIS = uuid.UUID("00000000-0000-4000-8000-000000000001")


def request(diagnosis_id=DIAGNOSIS, confirmed=True) -> ContractDiagnosisLinkRequest:
    return ContractDiagnosisLinkRequest(diagnosis_id=diagnosis_id, same_place_confirmed=confirmed)


def error_of(call) -> tuple[int, str]:
    with pytest.raises(AppError) as error:
        call()
    return error.value.status, error.value.code


@pytest.mark.parametrize("status", ["needs_review", "confirmed"])
@pytest.mark.parametrize("body", [request(), request(None, None), request(None, False)])
def test_analyzed_contract_can_be_linked_or_unlinked(status, body):
    service.check_link_request(status, body)


@pytest.mark.parametrize(
    ("status", "code"), [("processing", "contract_processing"), ("failed", "contract_failed")]
)
@pytest.mark.parametrize("body", [request(), request(confirmed=False), request(None, None)])
def test_unfinished_contract_is_409_before_other_checks(status, code, body):
    # 해제 요청과 같은 자리 미확인 요청도 상태를 먼저 본다.
    assert error_of(lambda: service.check_link_request(status, body)) == (409, code)


@pytest.mark.parametrize("confirmed", [None, False])
def test_linking_without_same_place_confirmation_is_422(confirmed):
    body = request(confirmed=confirmed)

    assert error_of(lambda: service.check_link_request("confirmed", body)) == (
        422,
        "same_place_unconfirmed",
    )


class FakeSession:
    """쿼리를 실행하지 않고 커밋·되돌리기 여부만 기록한다."""

    def __init__(self):
        self.executed = []
        self.calls = []

    async def execute(self, statement):
        self.executed.append(statement)

    async def commit(self):
        self.calls.append("commit")

    async def rollback(self):
        self.calls.append("rollback")


class FakeContract:
    def __init__(self, status="confirmed", diagnosis_id=None):
        self.status = status
        self.diagnosis_id = diagnosis_id
        self.updated_at = None


@pytest.fixture
def link(monkeypatch):
    """계약·진단 조회를 가짜로 바꿔 A33을 실행하고, 부른 순서를 돌려준다."""

    def run(contract, body, diagnosis_visible=True):
        db, steps = FakeSession(), []

        async def find(_db, _user_id, _contract_id, lock=False):
            steps.append(f"find lock={lock}")
            if contract is None:
                raise AppError(404, "not_found", "계약을 찾을 수 없습니다")
            return contract

        async def check_diagnosis(_db, _user_id, _diagnosis_id):
            steps.append("check_diagnosis")
            if not diagnosis_visible:
                raise AppError(404, "not_found", "진단을 찾을 수 없습니다")

        async def detail(_db, found):
            return found

        monkeypatch.setattr(service, "_find", find)
        monkeypatch.setattr(service, "_check_diagnosis", check_diagnosis)
        monkeypatch.setattr(service, "_detail", detail)
        try:
            asyncio.run(service.link_diagnosis(db, uuid.uuid4(), uuid.uuid4(), body))
        except AppError as error:
            return db, steps, (error.status, error.code)
        return db, steps, None

    return run


def test_hidden_contract_is_404_first(link):
    db, steps, error = link(None, request(confirmed=False), diagnosis_visible=False)

    assert error == (404, "not_found")
    assert steps == ["find lock=True"]
    assert db.executed == []


@pytest.mark.parametrize(
    ("contract", "body", "expected"),
    [
        (FakeContract("processing"), request(confirmed=False), (409, "contract_processing")),
        (FakeContract(), request(confirmed=False), (422, "same_place_unconfirmed")),
        # 지금과 같은 진단이어도 확인값이 없으면 422다.
        (
            FakeContract(diagnosis_id=DIAGNOSIS),
            request(confirmed=None),
            (422, "same_place_unconfirmed"),
        ),
    ],
)
def test_rejected_request_does_not_look_up_the_diagnosis(link, contract, body, expected):
    db, steps, error = link(contract, body, diagnosis_visible=False)

    assert error == expected
    assert steps == ["find lock=True"]
    assert db.executed == []
    assert db.calls == ["rollback"]


@pytest.mark.parametrize("current", [None, DIAGNOSIS])
def test_hidden_diagnosis_is_404_and_changes_nothing(link, current):
    # 지금 연결된 진단이 숨겨진 경우에도 같은 진단 확인보다 404가 먼저다.
    contract = FakeContract(diagnosis_id=current)

    db, _, error = link(contract, request(), diagnosis_visible=False)

    assert error == (404, "not_found")
    assert db.executed == []
    assert db.calls == ["rollback"]
    assert contract.diagnosis_id == current


@pytest.mark.parametrize(("current", "body"), [(DIAGNOSIS, request()), (None, request(None, None))])
def test_same_diagnosis_changes_nothing(link, current, body):
    contract = FakeContract(diagnosis_id=current)

    db, _, error = link(contract, body)

    assert error is None
    assert db.executed == []
    assert contract.updated_at is None


@pytest.mark.parametrize(
    ("current", "body"),
    [
        (None, request()),
        (uuid.uuid4(), request()),
        (DIAGNOSIS, request(None, None)),
    ],
)
def test_change_deletes_calculations_and_commits_once(link, current, body):
    contract = FakeContract(diagnosis_id=current)

    db, steps, error = link(contract, body)

    assert error is None
    assert [statement.__visit_name__ for statement in db.executed] == ["delete", "update"]
    assert db.calls == ["commit"]
    assert contract.diagnosis_id == body.diagnosis_id
    assert contract.updated_at is not None
    # 해제할 때는 진단을 찾지 않는다.
    assert ("check_diagnosis" in steps) is (body.diagnosis_id is not None)
