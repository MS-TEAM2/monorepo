# ruff: noqa: E501
"""LLM 이 고른 줄을 코드로 거르는 규칙 시험 (SCRUM-268).

아래 줄은 위험 특약이 없는 가상 계약서(평가용 가상 문서)에서 가져왔다. 개발 자료이며 평가에는
쓰지 않는다. 이 줄들은 R01–R08 이나 `추가 확인 항목` 으로 나가면 안 된다.
"""

import asyncio
import json

import pytest

from ai_core.contract.extract_fake import FakeLlmClient
from ai_core.contract.law_review import LawServices, check_laws
from ai_core.contract.law_search import LawArticle, LawHit
from ai_core.contract.law_search_fake import FakeEmbedder, FakeLawSearcher
from ai_core.contract.line_rules import is_boilerplate_line, is_exempt, is_plain_line
from ai_core.contract.masking import MaskedContract, MaskedPage
from ai_core.contract.risk import analyze_risks

PAGE1 = (
    "점포 임대차 계약서 (평가용 가상 문서 · 실제 효력 없음)",
    '임대인 [이름1](이하 "갑")와 임차인 [이름2](이하 "을")은 아래 점포의 임대차에 관하여',
    "다음과 같이 합의한다.",
    "목적물: 서울특별시 가상구 시범로 18, 1층 105호 (전용 40㎡)",
    "용도: 분식점(김밥·라면)",
    "1. 보증금: 금 15,000,000원",
    "2. 월 임대료: 금 1,600,000원(부가가치세 별도), 매월 5일 지급",
    "3. 관리비: 월 100,000원(부가가치세 포함). 건물 청소비와 공용 전기료를 포함한다.",
    "4. 기간: 2027년 12월 1일부터 2029년 11월 30일까지",
    "5. 임대료 고정: 계약기간 동안 임대료는 처음 정한 금액으로 고정한다.",
    "6. 중도해지: 을은 3개월 전에 서면으로 통지하고 해지할 수 있으며, 이 경우 위약금은 월 임대료 3개월분으로 한다.",
)
PAGE2 = (
    "7. 반환: 계약이 끝나면 을은 자신이 들여온 집기와 설치한 시설을 거두어 가고 인도받을 때의 상태로 돌려놓는다. 다만 시간이 지나며 자연스럽게 생긴 마모는 그대로 둔다.",
    "8. 수리: 점포를 쓰면서 생기는 작은 수리와 을의 잘못으로 생긴 파손은 을이 고치고, 건물 뼈대·지붕·수도관·전기 간선 등 주요 부분은 갑이 고친다.",
    "9. 권리금: 갑은 을이 주선한 신규 임차인과의 계약을 정당한 사유 없이 거절하지 않는다.",
    "10. 갱신: 을의 계약갱신요구권은 「상가건물 임대차보호법」에서 정한 바에 따른다.",
    "11. 영업신고: 을이 자신의 잘못 없이 영업신고를 하지 못하면 계약을 해제할 수 있으며 갑은 받은 보증금과 임대료를 돌려준다.",
    "2027년 11월 10일",
    "(갑) 성명 [이름1] / 주민등록번호 [주민등록번호1]",
    "주소 [주소1]",
    "전화 [전화1]",
    "임대료 계좌 [계좌1] (예금주 [이름1])",
)
CONTRACT = MaskedContract(pages=(MaskedPage(1, PAGE1), MaskedPage(2, PAGE2)), counts={})


def run(coro):
    return asyncio.run(coro)


@pytest.mark.parametrize("text", PAGE1[:9] + PAGE2[5:] + PAGE1[4:5])
def test_plain_lines_are_not_additional_checks(text):
    assert is_plain_line(text)


@pytest.mark.parametrize("text", [PAGE1[9], PAGE1[10], *PAGE2[:5]])
def test_topic_lines_are_not_additional_checks(text):
    # R01–R08 이 판단하는 주제는 추가 확인 항목이 아니다
    assert is_plain_line(text)


@pytest.mark.parametrize(
    "text",
    [
        "1. 임대인은 예고 없이 점포에 들어온다.",
        "건물이 팔리면 계약은 끝난다.",
        "2. 월 임대료: 금 1,600,000원. 연체하면 연 24%의 이자를 낸다.",
        "임차인은 임대인의 동의 없이 점포를 다른 사람에게 빌려줄 수 없다.",
    ],
)
def test_real_clauses_are_kept(text):
    assert not is_plain_line(text)


@pytest.mark.parametrize(
    ("rule_id", "text"),
    [
        ("R03", PAGE1[9]),
        ("R01", PAGE1[10]),
        ("R02", PAGE2[0]),
        ("R07", PAGE2[1]),
        ("R05", PAGE2[2]),
        ("R06", PAGE2[3]),
        ("R04", PAGE1[7]),
    ],
)
def test_opposite_of_risk_is_exempt(rule_id, text):
    assert is_exempt(rule_id, text)


@pytest.mark.parametrize(
    ("rule_id", "text"),
    [
        ("R03", "임대료는 임대인이 일방적으로 정하며 매년 올릴 수 있다."),
        ("R03", "임대료는 고정한다. 다만 임대인이 언제든 조정할 수 있다."),
        ("R01", "위약금은 월 임대료 3개월분이며 남은 기간의 월세도 모두 낸다."),
        ("R01", "위약금은 월 임대료 6개월분으로 한다."),
        ("R04", "관리비: 월 100,000원을 포함한다. 임대인이 임의로 조정할 수 있다."),
        ("R05", "을은 권리금을 주장하지 않는다."),
        ("R06", "을은 갱신을 요구하지 않기로 한다."),
        ("R02", "원상복구는 신축 당시 상태로 한다."),
        ("R07", "모든 수선비는 을이 부담한다."),
    ],
)
def test_risky_lines_are_not_exempt(rule_id, text):
    assert not is_exempt(rule_id, text)


def test_unknown_rule_is_not_exempt():
    assert not is_exempt("R99", PAGE1[9])


def test_risk_analysis_drops_exempt_lines_but_keeps_real_risk():
    risky = MaskedContract(
        pages=(MaskedPage(1, (PAGE1[9], "임대료는 임대인이 일방적으로 올릴 수 있다.")),), counts={}
    )
    answer = json.dumps(
        {
            "findings": [
                {"rule_id": "R03", "page": 1, "line": 1, "confidence": 0.9},
                {"rule_id": "R03", "page": 1, "line": 2, "confidence": 0.9},
            ]
        }
    )
    found = run(analyze_risks(risky, FakeLlmClient(answer)))
    assert [(f.rule_id, f.line_no) for f in found] == [("R03", 2)]


def test_virtual_contract_has_no_risk_findings():
    # LLM 이 모든 줄을 가장 나쁘게 고르는 경우에도 면제 줄은 남지 않는다
    candidates = [
        {"rule_id": rule_id, "page": page, "line": line, "confidence": 0.99}
        for rule_id, page, line in (
            ("R03", 1, 10),
            ("R01", 1, 11),
            ("R02", 2, 1),
            ("R07", 2, 2),
            ("R05", 2, 3),
            ("R06", 2, 4),
        )
    ]
    answer = json.dumps({"findings": candidates})
    assert run(analyze_risks(CONTRACT, FakeLlmClient(answer))) == []


def test_law_review_skips_plain_clauses_and_ignores_plain_picks():
    article = LawArticle("가상법", "1", "제목", "조문본문", "2026-01-01", "https://x.invalid", "x")
    prompts: list[str] = []

    def reply(system: str, user: str) -> str:
        prompts.append(user)
        # LLM 이 제외 규칙을 어기고 금액 줄과 권리금 줄까지 고른다
        picks = [{"page": 1, "line": n, "laws": ["A1"]} for n in range(1, 12)]
        picks += [{"page": 2, "line": n, "laws": ["A1"]} for n in range(1, 11)]
        return json.dumps({"items": picks})

    services = LawServices(
        FakeEmbedder(),
        FakeLawSearcher({"": [LawHit(article, 1.0)]}),
        FakeLlmClient(reply),
    )
    result = run(check_laws(CONTRACT, services))
    assert result.status == "ok"
    assert result.items == ()  # 이 계약서에는 추가 확인할 줄이 없다


@pytest.mark.parametrize(
    "text",
    [
        "[주소1]",  # 마스킹 표시만 있는 줄
        "[이름1] [이름2]",
        "소재지",  # 서식의 칸 이름
        "지목 대 면적 62.4 m2",  # 서식의 칸 이름과 값
        "[임차 상가건물의 표시]",  # 대괄호 제목
        "임대인([이름1])과 임차인([이름2])은 아래와 같이 임대차 계약을 체결한다",  # 서두
    ],
)
def test_form_headings_placeholders_and_fields_are_not_judged(text):
    assert is_boilerplate_line(text)
    assert is_plain_line(text)


@pytest.mark.parametrize(
    "text",
    [
        "임차인은 임대인의 동의 없이 점포를 다른 사람에게 빌려줄 수 없다.",
        "건물이 팔리면 계약은 끝난다.",
        "임차인은 계약 종료 시 모든 시설을 원상복구한다",
        "임대인은 예고 없이 점포에 들어온다",
    ],
)
def test_real_clauses_are_still_judged(text):
    assert not is_boilerplate_line(text)
