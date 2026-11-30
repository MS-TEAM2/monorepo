"""A17 조건 확인의 업무 규칙(상태·값·필수 조건). DB 동작은 test_contract_db.py."""

import pytest

from app.contracts import service
from app.contracts.schemas import ContractTermsUpdateRequest
from app.errors import AppError

FULL = {"monthly_rent": 2_700_000, "start_date": "2026-12-01", "end_date": "2028-11-30"}


def request(terms: dict, complete: bool = False) -> ContractTermsUpdateRequest:
    return ContractTermsUpdateRequest.model_validate(
        {
            "terms": [{"term_key": k, "confirmed_value": v} for k, v in terms.items()],
            "complete": complete,
        }
    )


def plan(terms: dict, complete=False, status="needs_review", confirmed=None):
    return service.plan_terms_update(status, confirmed or {}, request(terms, complete))


def error_of(call) -> tuple[int, str]:
    with pytest.raises(AppError) as error:
        call()
    return error.value.status, error.value.code


# 상태


@pytest.mark.parametrize(
    ("status", "code"), [("processing", "contract_processing"), ("failed", "contract_failed")]
)
def test_unfinished_contract_is_409(status, code):
    assert error_of(lambda: plan(FULL, status=status)) == (409, code)


@pytest.mark.parametrize("status", ["needs_review", "confirmed"])
@pytest.mark.parametrize(
    ("complete", "next_status"), [(True, "confirmed"), (False, "needs_review")]
)
def test_complete_decides_next_status(status, complete, next_status):
    assert plan(FULL, complete=complete, status=status).status == next_status


# 필수 조건


@pytest.mark.parametrize("missing", ["monthly_rent", "start_date", "end_date"])
def test_complete_requires_rent_and_period(missing):
    terms = {k: v for k, v in FULL.items() if k != missing}

    assert error_of(lambda: plan(terms, complete=True)) == (422, "terms_incomplete")


def test_complete_uses_already_confirmed_values():
    result = plan({"deposit": 30_000_000}, complete=True, confirmed=FULL)

    assert result.status == "confirmed"
    assert result.values == {"deposit": 30_000_000}


def test_cancelling_a_required_value_blocks_complete():
    terms = {"monthly_rent": None}

    assert error_of(lambda: plan(terms, complete=True, confirmed=FULL)) == (422, "terms_incomplete")
    # 확인 중으로 두면 취소할 수 있다.
    assert plan(terms, confirmed=FULL).values == {"monthly_rent": None}


def test_empty_update_without_complete_is_allowed():
    result = plan({}, confirmed=FULL)

    assert (result.status, result.values) == ("needs_review", {})


# 값 형식


EARLY = {
    "allowed": True,
    "penalty_amount": 3_000_000,
    "notice_months": 3,
    "penalty_covers_remaining_rent": None,
}
RESTORATION = {"scope": "모든 시설", "estimated_cost": None}


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("deposit", 0),
        ("deposit", 10_000_000_000),
        ("monthly_rent", 1),
        ("management_fee", 300_000),
        ("rent_vat_included", False),
        ("start_date", "2026-12-01"),
        ("annual_increase_rate", 0),
        ("annual_increase_rate", 0.05),
        ("annual_increase_rate", 1),
        ("early_termination", EARLY),
        ("early_termination", dict.fromkeys(EARLY)),
        ("restoration", RESTORATION),
        ("restoration", {"scope": "가" * 500, "estimated_cost": 0}),
    ],
)
def test_valid_values_are_kept(key, value):
    assert plan({key: value}).values == {key: value}


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("deposit", -1),
        ("deposit", 10_000_000_001),
        ("deposit", 1.5),
        ("deposit", 1.0),
        ("deposit", True),
        ("deposit", "1000"),
        ("monthly_rent", 0),
        ("rent_vat_included", 1),
        ("rent_vat_included", "true"),
        ("start_date", "2026/12/01"),
        ("start_date", "2026-02-30"),
        ("start_date", "2026-12-01T00:00:00"),
        ("start_date", 20261201),
        ("annual_increase_rate", -0.01),
        ("annual_increase_rate", 1.01),
        ("annual_increase_rate", True),
        ("early_termination", {**EARLY, "notice_months": 121}),
        ("early_termination", {**EARLY, "penalty_amount": -1}),
        ("early_termination", {**EARLY, "allowed": "yes"}),
        ("early_termination", {**EARLY, "unknown": 1}),
        ("early_termination", {k: v for k, v in EARLY.items() if k != "allowed"}),
        ("early_termination", 3_000_000),
        ("restoration", {"scope": "가" * 501, "estimated_cost": None}),
        ("restoration", {"scope": None, "estimated_cost": -1}),
        ("restoration", "모든 시설"),
    ],
)
def test_value_not_matching_key_is_invalid_term(key, value):
    assert error_of(lambda: plan({key: value})) == (422, "invalid_term")


@pytest.mark.parametrize(
    ("terms", "confirmed"),
    [
        ({"start_date": "2026-12-01", "end_date": "2026-12-01"}, {}),
        ({"start_date": "2026-12-02", "end_date": "2026-12-01"}, {}),
        # 이미 확인한 종료일과 비교한다.
        ({"start_date": "2029-01-01"}, FULL),
    ],
)
def test_start_must_be_before_end(terms, confirmed):
    assert error_of(lambda: plan(terms, confirmed=confirmed)) == (422, "invalid_term")


def test_invalid_term_error_does_not_echo_value():
    secret = {"scope": "비밀 특약 문장" * 100, "estimated_cost": None}

    with pytest.raises(AppError) as error:
        plan({"restoration": secret})

    assert "비밀 특약" not in error.value.detail
