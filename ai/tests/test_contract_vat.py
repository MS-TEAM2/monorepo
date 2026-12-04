"""부가세 불명 판정(vat)과 특약 결과에 합치는 동작. 모두 직접 만든 문장이다."""

import asyncio
import json

import pytest

from ai_core.contract import risk
from ai_core.contract.extract_fake import FakeLlmClient
from ai_core.contract.masking import MaskedContract, MaskedPage
from ai_core.contract.vat import unclear_vat_positions


def positions(*pages: list[str]) -> dict[str, tuple[int, int]]:
    return unclear_vat_positions(
        {(p, n): text for p, page in enumerate(pages, 1) for n, text in enumerate(page, 1)}
    )


RENT = "월세는 매달 2,100,000원을 낸다."
MGMT = "관리비는 매월 150,000원으로 한다."


def test_each_item_without_vat_is_found_on_its_price_line():
    assert positions(["가상 문서", RENT, MGMT]) == {"rent": (1, 2), "management_fee": (1, 3)}


@pytest.mark.parametrize(
    "line",
    [
        "차임은 월 1,800,000원으로 한다.",
        "나. 월 임대료: 금 1,800,000원",
        "제1조 (차임) 차임 월 3,500,000원",
        "월 차임은 금 210만 원으로 한다.",
    ],
)
def test_rent_notations(line):
    assert positions([line]) == {"rent": (1, 1)}


def test_management_fee_name_in_heading():
    assert positions(["제2조 (관리비) 월 300,000원으로 한다."]) == {"management_fee": (1, 1)}


@pytest.mark.parametrize(
    "lines",
    [
        ["월세는 매달 2,100,000원(부가세 포함)을 낸다."],
        ["월세는 매달 2,100,000원이며 VAT 별도이다."],
        # 같은 문장이 줄과 쪽에서 나뉜다
        ["월세는 매달 2,100,000원을 내며", "부가가치세는 따로 낸다."],
        ["월세는 매달 2,100,000원(부가가치", "세 별도)으로 한다."],
        # 다른 문장이 항목 이름과 함께 적는다
        [RENT, "차임에는 부가가치세가 포함되어 있다."],
        [RENT, "제9조 월세의 부가세는 임차인이 따로 낸다."],
    ],
)
def test_rent_vat_known(lines):
    assert "rent" not in positions(lines)


@pytest.mark.parametrize(
    "other",
    [
        "위의 모든 금액에는 부가가치세가 들어 있지 않다.",
        "이 계약의 모든 금액은 부가세 별도이다.",
        "상기 금액은 부가가치세를 포함한다.",
        "차임과 관리비의 부가세는 별도이다.",
    ],
)
def test_statement_for_all_amounts_covers_both(other):
    assert positions([RENT, MGMT, other]) == {}


@pytest.mark.parametrize(
    "other",
    [
        "부가가치세는 별도로 한다.",  # 어느 금액인지 모른다
        "주차료는 부가세를 포함한다.",
    ],
)
def test_vat_sentence_without_a_known_target_finds_nothing(other):
    assert positions([RENT, MGMT, other]) == {}


@pytest.mark.parametrize(
    "other",
    [
        "부가가치세는 매월 세금계산서를 발행하여 청구한다.",
        "부가세는 3개월 세금계산서로 정산한다.",
        "부가세는 매월세금계산서로 청구한다.",
    ],
)
def test_tax_words_are_not_read_as_monthly_rent(other):
    """ "월 세금" 속 글자를 월세로 읽으면 대상 없는 부가세 문장을 월세 이야기로 오해한다."""
    assert positions([RENT, MGMT, other]) == {}


def test_vat_of_one_item_does_not_apply_to_the_other():
    assert positions([RENT, "관리비는 월 150,000원(부가세 별도)으로 한다."]) == {"rent": (1, 1)}
    assert positions(["월세는 2,100,000원(부가세 별도)으로 한다.", MGMT]) == {
        "management_fee": (1, 2)
    }


def test_list_lines_without_periods_stay_separate():
    lines = ["월세: 2,100,000원", "관리비: 150,000원(부가세 포함)"]
    assert positions(lines) == {"rent": (1, 1)}


@pytest.mark.parametrize(
    ("pages", "expected"),
    [
        ([["월 차임은 금", "2,100,000원으로 한다."]], (1, 2)),
        ([["보증금은 100원이고 월 차임은", "2,100,000원으로 한다."]], (1, 2)),
        ([["보증금과 월 차임 금 2,100,000원을 다음과 같이", "정한다."]], (1, 1)),
        # 쪽이 나뉘고 사이에 쪽 번호가 있다
        ([["월 차임은 금", "- 1 / 2 -"], ["2,100,000원으로 한다."]], (2, 1)),
    ],
)
def test_wrapped_price_points_to_the_amount_line(pages, expected):
    assert positions(*pages) == {"rent": expected}


def test_wrapped_vat_across_pages_is_known():
    assert positions(["월세는 매달 2,100,000원을 내며", "- 1 / 2 -"], ["부가세는 별도이다."]) == {}


@pytest.mark.parametrize(
    "line",
    [
        "보증금은 금 30,000,000원으로 한다.",
        "위약금은 월 차임 3,000,000원으로 한다.",
        "차임을 연체하면 임대료 10,000원을 더 낸다.",
        "월세는 100,000원 인상할 수 있다.",
        "월 차임 2,000,000원 이상인 경우에 적용한다.",
        "위약금은 월 차임 2개월분으로 한다.",
        "월세는 이백십만 원으로 한다.",  # 한글 숫자는 모른다
        "매달 내는 돈은 2,100,000원으로 한다.",  # 항목 이름이 없다
        "별도의 관리비는 걷지 않는다.",
        "관리비는 임대인이 청구하는 금액으로 한다.",
        "관리비는 0원으로 한다.",
    ],
)
def test_unsure_or_other_money_is_not_flagged(line):
    assert positions([line]) == {}


def test_two_different_prices_for_one_item_are_ambiguous():
    assert positions([RENT, "2년째 월세는 2,300,000원으로 한다."]) == {}
    assert positions([RENT, "월세 2,100,000원은 말일에 낸다."]) == {"rent": (1, 1)}


# ---------- 특약 결과에 합치기 ----------


def contract(*lines: str) -> MaskedContract:
    return MaskedContract(pages=(MaskedPage(1, lines),), counts={})


def analyze(masked, *findings):
    reply = json.dumps({"findings": list(findings)}, ensure_ascii=False)
    return asyncio.run(risk.analyze_risks(masked, FakeLlmClient(reply)))


def llm_item(rule_id, line, confidence=0.8):
    return {"rule_id": rule_id, "page": 1, "line": line, "confidence": confidence}


def test_code_finding_has_vat_texts_and_real_line():
    [found] = analyze(contract("가상 문서", RENT))
    assert (found.rule_id, found.severity, found.page_no, found.line_no) == ("R04", "medium", 1, 2)
    assert found.evidence_text == RENT
    assert (found.reason, found.question) == (risk.VAT_REASON, risk.VAT_QUESTION)
    assert found.check_points == risk.VAT_CHECK_POINTS
    assert found.confidence == risk.VAT_CONFIDENCE
    assert found.suggestion is None and found.law is None
    shown = found.reason + found.question + "".join(found.check_points)
    assert not any(word in shown for word in ("위법", "불법", "무효"))


def test_same_line_llm_r04_is_merged_keeping_both_texts():
    [found] = analyze(contract(MGMT), llm_item("R04", 1))
    rule = risk.RULES["R04"]
    assert rule.reason in found.reason and risk.VAT_REASON in found.reason
    assert found.check_points == rule.check_points + risk.VAT_CHECK_POINTS
    assert rule.question in found.question and risk.VAT_QUESTION in found.question


def test_other_rules_and_lines_are_not_merged():
    masked = contract(
        RENT[:-1] + "고, 임대인이 올릴 수 있다.", "관리비는 임대인이 청구하는 금액으로 한다."
    )
    found = analyze(masked, llm_item("R03", 1), llm_item("R04", 2))
    assert [(f.rule_id, f.line_no) for f in found] == [("R03", 1), ("R04", 1), ("R04", 2)]
    assert found[2].reason == risk.RULES["R04"].reason


def test_rent_and_fee_on_one_line_make_one_finding():
    found = analyze(contract("월세 2,100,000원, 관리비 150,000원으로 한다."))
    assert [(f.rule_id, f.line_no) for f in found] == [("R04", 1)]


def test_llm_failure_still_raises():
    with pytest.raises(risk.RiskAnalysisError):
        asyncio.run(risk.analyze_risks(contract(RENT), FakeLlmClient(error=True)))
