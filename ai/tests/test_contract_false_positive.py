"""독소조항이 아닌 줄에 주의·확인 필요가 붙지 않는지 (SCRUM-371).

LLM 은 줄 번호를 틀리게 대거나 정상 특약을 위험이라고 할 수 있다. 가짜 LLM 이 그렇게 답해도 코드가
걸러 내는지 본다. 실제 LLM 의 정확도가 아니라 코드 쪽 방어를 재는 시험이다. 모두 가상 계약서다.
"""

# ruff: noqa: E501
import asyncio
import json

from ai_core.contract.extract_fake import FakeLlmClient
from ai_core.contract.line_rules import is_building_description
from ai_core.contract.masking import MaskedContract, MaskedPage
from ai_core.contract.risk import analyze_risks
from ai_core.contract.synth import generate

# 사용자가 신고한 계약서 3쪽(촬영본 OCR 을 줄 단위로 옮긴 가상 사본)
PHOTO = (
    "제8조(계약의 종료와 권리금회수기회 보호) (1) 계약이 종료된 경우에 임차인은 임차 상가건물을 원상회복하여 임대인에게 반환하",
    "고, 이와 동시에 임대인은 보증금을 임차인에게 반환하여야 한다. (2) 임대인은 임대차기간이 끝나기 6개월 전부터 임대차 종료 시까",
    "지 「상가건물임대차보호법」 제10조의4제1항 각 호의 어느 하나에 해당하는 행위를 함으로써 권리금 계약에 따라 임차인이 주선한",
    "신규임차인이 되려는 자로부터 권리금을 지급받는 것을 방해하여서는 아니 된다. (3) 임대인이 제2항을 위반하여 임차인에게 손해",
    "를 발생하게 한 때에는 그 손해를 배상할 책임이 있다.",
    "제10조(비용의 정산) (1) 임차인은 계약이 종료된 경우 공과금과 관리비를 정산하여야 한다. (2) 임차인은 이미 납부한 관리비 중 장",
    "기수선충당금을 소유자에게 반환 청구할 수 있다.",
    "[특약사항]",
    "※ 조정 관련 특약 (1) 분쟁이 있는 경우 법원에 소를 제기하기 전에 상가건물임대차분쟁조정위원회에 조정을 신청하여야 한다( [ ]동의 / [",
    "]부동의 ).",
    "1. 임대인은 잔금 지급 시 등기사항전부증명서상 선순위 권리가 없음을 확인해 준다.",
    "2. 관리비는 전기·수도 사용량에 따라 실비 정산하며 정산 내역을 임차인에게 매월 공개한다.",
)
PHOTO_CONTRACT = MaskedContract(pages=(MaskedPage(1, PHOTO),), counts={})
TAIL = PHOTO.index("]부동의 ).") + 1  # 1부터 센 줄 번호


def run(contract, items):
    llm = FakeLlmClient(json.dumps({"findings": items}))
    return asyncio.run(analyze_risks(contract, llm))


def pick(rule_id, line, page=1):
    return {"rule_id": rule_id, "page": page, "line": line, "confidence": 0.9}


def test_reported_case_wrong_line_is_not_r05():
    """권리금이 없는 특약 조각 줄에 R05 를 붙이지 않는다."""
    assert run(PHOTO_CONTRACT, [pick("R05", TAIL)]) == []


def test_clause8_that_protects_rights_money_is_not_r05_on_any_line():
    """제8조는 상가임대차보호법 문구라 임차인에게 유리하다. 어느 줄을 골라도 R05 가 아니다."""
    assert run(PHOTO_CONTRACT, [pick("R05", n) for n in range(1, len(PHOTO) + 1)]) == []


def test_worst_case_llm_never_flags_the_adjustment_special_clause():
    everything = [pick(f"R0{k}", n) for n in range(1, len(PHOTO) + 1) for k in range(1, 9)]
    found = run(PHOTO_CONTRACT, everything)
    assert all("부동의" not in f.evidence_text for f in found)
    # 모든 규칙을 모든 줄에 붙여도, 규칙이 말하는 주제의 문장에만 남는다:
    # 원상회복 문장(R02), 관리비 정산 문장(R04). 나머지 규칙은 나오지 않는다
    assert sorted((f.rule_id, f.evidence_text[:5]) for f in found) == [
        ("R02", "(1) 계"),
        ("R04", "(1) 임"),
    ]


WRAPPED = (
    "특약사항 및 기타 합의 내용은 다음과 같다. 임차인은 계약이 끝날 때 신규 임차인을 주선할 수 없으며 권리금",
    "회수를 요구하지 않는다.",
)
RISKY_SENTENCE = (
    "임차인은 계약이 끝날 때 신규 임차인을 주선할 수 없으며 권리금 회수를 요구하지 않는다."
)


def test_wrapped_sentence_shows_the_whole_sentence_once():
    """끝 조각만 고르거나 두 줄을 모두 골라도, 같은 문장 하나로 보여 준다. 앞 문장은 붙이지 않는다."""
    contract = MaskedContract(pages=(MaskedPage(1, WRAPPED),), counts={})
    for picks in ([pick("R05", 1)], [pick("R05", 2)], [pick("R05", 1), pick("R05", 2)]):
        [finding] = run(contract, picks)
        assert finding.evidence_text == RISKY_SENTENCE


def test_building_description_line_is_not_a_clause():
    assert is_building_description("구조·용도 철근콘크리트조 / 제2종근린생활시설 면적 148.7 m2")
    assert is_building_description("면적 32㎡, 1층 일반음식점 용도")
    assert not is_building_description("임차인은 임대인의 동의 없이 용도를 변경하지 못한다.")


def test_synthetic_contracts_keep_every_risk_and_drop_misplaced_flags():
    """가상 계약서 120장: 정답 줄은 모두 남고, 틀린 줄·정상 특약 판정은 걸러진다."""
    old_r08_is_r07 = {"R08": "R07"}  # 생성기의 옛 R08(수선 면제)은 지금 R07 이다
    contracts = [c for seed in range(4) for c in generate(seed)]
    assert len(contracts) >= 100
    risks = found_risks = 0
    stray = []
    for c in contracts:
        contract = MaskedContract(
            pages=tuple(MaskedPage(i + 1, tuple(p)) for i, p in enumerate(c["pages"])), counts={}
        )
        truth = {
            (r["page"], r["line"]): old_r08_is_r07.get(r["rule_id"], r["rule_id"])
            for r in c["risks"]
        }
        negatives = {(n["page"], n["line"]) for n in c["negatives"]}
        ask = [pick(rule, line, page) for (page, line), rule in truth.items()]
        risks += len(truth)
        found_risks += len({(f.page_no, f.line_no) for f in run(contract, ask)} & set(truth))
        # 정답도 정상 특약도 아닌 모든 줄에 모든 규칙을 붙이고, 정상 특약은 위험이라고 한다
        wrong = [
            pick(f"R0{k}", n + 1, p + 1)
            for p, page in enumerate(c["pages"])
            for n in range(len(page))
            if (p + 1, n + 1) not in truth and (p + 1, n + 1) not in negatives
            for k in range(1, 9)
        ]
        flagged_safe = [pick(n["rule_id"], n["line"], n["page"]) for n in c["negatives"]]
        for f in run(contract, wrong) + run(contract, flagged_safe):
            if f.confidence < 1.0:  # 1.0 은 코드가 찾은 부가세 불명(R04)이라 LLM 과 무관하다
                stray.append((c["id"], f.rule_id, f.evidence_text))
    assert found_risks == risks
    assert stray == []
