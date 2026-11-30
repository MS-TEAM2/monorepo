"""A18 계약 조건 반영의 계산 규칙(DB 없음). 저장·상태 검사는 test_contract_db.py."""

import json

import pytest

from app.contracts import service
from app.contracts.schemas import ContractApplication, ContractApplyExit
from app.diagnoses.calculations import (
    ASSUMPTION_DEPOSIT_RETURNED,
    ASSUMPTION_NO_PENALTY,
    ASSUMPTION_NO_RESTORATION_COST,
    ASSUMPTION_PENALTY_COVERAGE_UNKNOWN,
    ASSUMPTION_SUNK_COSTS,
)
from app.errors import AppError

# API 명세서 A09 요청 예시의 진단 입력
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
EXIT = ContractApplyExit(month=12, obligation_months=6, restoration_cost=5_000_000)


def plan(confirmed=None, exit_body=EXIT, costs=COSTS):
    return service.plan_application(costs, confirmed or {}, exit_body)


def test_spec_example_rent_and_deposit():
    # API 명세서 A18 응답 예시: 월세 250만 → 270만, 보증금 3,000만 → 3,500만
    result = plan({"monthly_rent": 2_700_000, "deposit": 35_000_000})

    assert result.before.model_dump() == {
        "monthly_rent": 2_500_000,
        "break_even_sales": 11_666_667,
        "monthly_profit": 800_000,
        "estimated_loss": 21_800_000,
    }
    assert result.after.model_dump() == {
        "monthly_rent": 2_700_000,
        "break_even_sales": 12_000_000,
        "monthly_profit": 600_000,
        "estimated_loss": 23_000_000,
    }
    assert [c.model_dump() for c in result.term_changes] == [
        {"term_key": "deposit", "before": 30_000_000, "after": 35_000_000, "affects_profit": False},
        {
            "term_key": "monthly_rent",
            "before": 2_500_000,
            "after": 2_700_000,
            "affects_profit": True,
        },
    ]
    assert result.assumptions == [
        ASSUMPTION_SUNK_COSTS,
        ASSUMPTION_DEPOSIT_RETURNED,
        ASSUMPTION_NO_PENALTY,
        service.ASSUMPTION_VAT_FROM_DIAGNOSIS,
        service.ASSUMPTION_SAME_EXIT,
    ]
    assert result.applied_terms == ["monthly_rent"]
    assert result.costs["monthly_rent"] == 2_700_000
    assert result.affordable_rent == 3_300_000


def test_without_confirmed_terms_after_equals_before():
    result = plan({})

    assert result.after == result.before
    assert (result.term_changes, result.applied_terms) == ([], [])
    assert result.costs == COSTS
    assert service.ASSUMPTION_VAT_FROM_DIAGNOSIS not in result.assumptions


def test_confirmed_vat_converts_rent_and_drops_assumption():
    result = plan({"monthly_rent": 2_700_000, "rent_vat_included": True})

    # 270만 ÷ 1.1 = 2,454,545.45 → 공급가 2,454,545
    assert result.after.monthly_rent == 2_454_545
    assert service.ASSUMPTION_VAT_FROM_DIAGNOSIS not in result.assumptions
    assert [c.term_key for c in result.term_changes] == ["monthly_rent", "rent_vat_included"]


def test_same_value_as_diagnosis_is_not_a_change():
    result = plan({"monthly_rent": 2_500_000, "rent_vat_included": False})

    assert result.term_changes == []
    assert result.applied_terms == ["monthly_rent", "rent_vat_included"]


def test_direct_exit_value_wins_over_contract_value():
    confirmed = {"restoration": {"scope": "모든 시설", "estimated_cost": 9_000_000}}

    direct = plan(confirmed)
    from_contract = plan(confirmed, ContractApplyExit(month=12, obligation_months=6))

    # 직접 입력한 원상복구비 500만이 계약값 900만보다 우선한다.
    assert direct.after.estimated_loss == direct.before.estimated_loss == 21_800_000
    # 직접 입력이 없으면 before는 0과 가정, after는 확인한 계약값을 쓴다.
    assert from_contract.before.estimated_loss == 16_800_000
    assert from_contract.after.estimated_loss == 25_800_000
    assert ASSUMPTION_NO_RESTORATION_COST not in from_contract.assumptions
    assert from_contract.applied_terms == ["restoration"]


def test_confirmed_penalty_uses_larger_value_when_coverage_unknown():
    early = {
        "allowed": True,
        "penalty_amount": 20_000_000,
        "notice_months": 3,
        "penalty_covers_remaining_rent": None,
    }

    result = plan({"early_termination": early})

    # 남은 의무 (250만 + 30만) × 6 = 1,680만보다 위약금 2,000만이 크다. + 원상복구 500만
    assert result.after.estimated_loss == 25_000_000
    assert ASSUMPTION_PENALTY_COVERAGE_UNKNOWN in result.assumptions
    assert ASSUMPTION_NO_PENALTY not in result.assumptions
    assert result.before.estimated_loss == 21_800_000


def test_confirmed_penalty_separate_from_remaining_rent_is_added():
    early = {
        "allowed": True,
        "penalty_amount": 3_000_000,
        "notice_months": None,
        "penalty_covers_remaining_rent": False,
    }

    assert plan({"early_termination": early}).after.estimated_loss == 24_800_000


def test_increase_rate_applies_from_second_year():
    result = plan({"annual_increase_rate": 0.05})

    # 13–18개월 월세 262.5만. (262.5만 + 30만) × 6 + 500만
    assert result.after.estimated_loss == 22_550_000
    # 첫해 손익은 그대로다.
    assert result.after.break_even_sales == result.before.break_even_sales
    [change] = result.term_changes
    assert (change.before, change.after, change.affects_profit) == (None, 0.05, True)


@pytest.mark.parametrize("rate", [0.03333, 0.0333])
def test_increase_rate_is_rounded_to_four_decimals(rate):
    assert (
        plan({"annual_increase_rate": rate}).after == plan({"annual_increase_rate": 0.0333}).after
    )


@pytest.mark.parametrize("rate", [1, 1.0, 0.99996])
def test_increase_rate_of_one_cannot_be_calculated(rate):
    with pytest.raises(AppError) as error:
        plan({"annual_increase_rate": rate})

    assert (error.value.status, error.value.code) == (422, "validation_error")


def test_period_terms_do_not_affect_profit():
    result = plan({"start_date": "2026-12-01", "end_date": "2028-11-30"})

    assert result.after == result.before
    assert [(c.term_key, c.before, c.affects_profit) for c in result.term_changes] == [
        ("start_date", None, False),
        ("end_date", None, False),
    ]
    assert result.applied_terms == []


def test_without_expected_sales_profit_and_loss_are_null():
    result = plan({"monthly_rent": 2_700_000}, costs=COSTS | {"expected_monthly_sales": None})

    for snapshot in (result.before, result.after):
        assert (snapshot.monthly_profit, snapshot.estimated_loss) == (None, None)
    assert result.after.break_even_sales == 12_000_000
    assert result.assumptions == [
        service.ASSUMPTION_VAT_FROM_DIAGNOSIS,
        service.ASSUMPTION_SAME_EXIT,
    ]


def test_saved_values_round_trip_to_a16_application():
    result = plan({"monthly_rent": 2_700_000, "end_date": "2028-11-30"})
    stored = json.loads(json.dumps({"comparison": result.comparison(), **result.inputs()}))

    assert stored["applied_terms"] == ["monthly_rent"]
    assert stored["exit"] == EXIT.model_dump()
    application = ContractApplication(
        **stored["comparison"],
        assumptions=result.assumptions,
        simulation_id="00000000-0000-4000-8000-000000000006",
        exit=stored["exit"],
        created_at="2026-11-30T00:00:00Z",
    )
    assert application.after == result.after
    assert application.term_changes == result.term_changes
