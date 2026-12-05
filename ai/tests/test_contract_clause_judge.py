# ruff: noqa: E501
"""특약별 법령 근거 판정 시험 (SCRUM-268). 가짜 클라이언트와 가상 문장·조문만 쓴다."""

import asyncio
import csv
import json

import pytest

from ai_core.contract.clause_judge import (
    PLAIN_PATH,
    REASON_TYPES,
    RULE_TOPICS,
    SCOPE_PATH,
    ClauseJudging,
    LineJudgment,
    in_rule_scope,
    judge_clauses,
    judged_clauses,
    merge_judgments,
    with_plain,
)
from ai_core.contract.extract_fake import FakeLlmClient
from ai_core.contract.law_export import article_no
from ai_core.contract.law_review import LawCitation, LawServices
from ai_core.contract.law_search import LawArticle, LawHit
from ai_core.contract.law_search_fake import FakeEmbedder, FakeLawSearcher
from ai_core.contract.masking import MaskedContract, MaskedPage
from ai_core.contract.risk import RULES, Finding

LAW = "상가건물 임대차보호법"
RIGHTS = LawArticle(
    LAW, "10의4", "권리금 회수기회 보호", "가상 본문", "2026-05-12", "https://x.invalid", "x"
)
EVICT = LawArticle(
    "민법", "621", "임대차의 등기", "가상 본문", "2026-03-17", "https://x.invalid", "x"
)

LINES = (
    "점포 임대차 계약서 (평가용 가상 문서 · 실제 효력 없음)",  # 표제
    '임대인 [이름1](이하 "갑")와 임차인 [이름2](이하 "을")은 아래 점포의 임대차에 관하여',
    "2. 월 임대료: 금 1,600,000원(부가가치세 별도), 매월 5일 지급",  # 조건
    "9. 권리금: 갑은 을이 주선한 신규 임차인과의 계약을 정당한 사유 없이 거절하지 않는다.",
    "12. 임차인은 임대인의 동의 없이 간판을 바꿀 수 없다.",
    "2027년 11월 10일",
)
CONTRACT = MaskedContract(pages=(MaskedPage(1, LINES),), counts={})


def run(coro):
    return asyncio.run(coro)


def services(items=(), *, hits=(RIGHTS, EVICT), search_error=None, answer=None):
    body = answer if answer is not None else json.dumps({"items": list(items)})
    llm = FakeLlmClient(lambda system, user: body)
    searcher = (
        FakeLawSearcher(error=search_error)
        if search_error
        else FakeLawSearcher({"": [LawHit(a, 2.0 - n) for n, a in enumerate(hits)]})
    )
    return LawServices(FakeEmbedder(), searcher, llm)


def pick(line, laws=("A1",), type="unclear_scope", page=1):
    return {"page": page, "line": line, "type": type, "laws": list(laws)}


def citation(article=RIGHTS):
    return LawCitation(article.law_name, article.article_no, article.title, "d", "u")


def finding(rule_id="R05", line=4, severity=None):
    rule = RULES[rule_id]
    return Finding(
        rule_id=rule_id,
        severity=severity or rule.severity,
        evidence_text=LINES[line - 1],
        page_no=1,
        line_no=line,
        reason=rule.reason,
        check_points=rule.check_points,
        question=rule.question,
        confidence=0.9,
    )


def test_rule_topics_cover_all_rules_and_scope_loads():
    assert set(RULE_TOPICS) == set(RULES)
    assert in_rule_scope("R05", citation(RIGHTS))
    assert not in_rule_scope("R05", citation(EVICT))  # 등기 조문은 권리금 근거가 아니다


def test_judged_clauses_skip_parties_dates_titles_and_conditions():
    kept = [clause.positions for clause in judged_clauses(CONTRACT)]
    # 마지막 조항 뒤의 날짜 줄은 그 조항에 붙는다. 판정 줄에서는 빠진다(아래 시험)
    assert kept == [((1, 4),), ((1, 5), (1, 6))]


def test_every_judged_line_is_reported_and_unpicked_ones_are_ok():
    judging = run(judge_clauses(CONTRACT, services()))

    assert judging.status == "ok"
    assert [(i.line_no, i.verdict) for i in judging.items] == [(4, "ok"), (5, "ok")]


def test_cited_candidate_law_makes_a_check_line():
    judging = run(judge_clauses(CONTRACT, services([pick(5, ["A1", "A2"], "stricter_than_law")])))

    [line] = [i for i in judging.items if i.verdict == "check"]
    assert line.line_no == 5 and line.reason_type == "stricter_than_law"
    assert [law.article_no for law in line.laws] == ["10의4", "621"]


@pytest.mark.parametrize(
    "bad",
    [
        pick(2),  # 판정 대상이 아닌 조건 줄
        pick(1),  # 표제
        pick(5, ["A9"]),  # 검색 결과에 없는 조문
        pick(5, []),  # 인용 없음
        pick(5, type="made_up"),  # 모르는 유형
        {"page": 1, "line": 5, "laws": ["A1"]},  # 유형 없음
        {"page": True, "line": 5, "type": "unclear_scope", "laws": ["A1"]},
        "문자열",
    ],
)
def test_unsupported_picks_stay_ok(bad):
    judging = run(judge_clauses(CONTRACT, services([bad])))
    assert all(item.verdict == "ok" for item in judging.items)


def test_min_score_drops_weak_hits_before_the_prompt():
    prompts = []
    llm = FakeLlmClient(lambda s, u: prompts.append(u) or json.dumps({"items": []}))
    laws = LawServices(
        FakeEmbedder(), FakeLawSearcher({"": [LawHit(RIGHTS, 2.0), LawHit(EVICT, 0.1)]}), llm
    )

    run(judge_clauses(CONTRACT, laws, min_score=1.0))

    assert "10의4" in prompts[0] and "임대차의 등기" not in prompts[0]


def test_search_failure_is_failed_not_an_exception():
    assert run(judge_clauses(CONTRACT, services(search_error=RuntimeError()))) == ClauseJudging(
        "failed"
    )


def test_bad_llm_answer_is_failed():
    assert run(judge_clauses(CONTRACT, services(answer="not json"))).status == "failed"


def test_unmasked_input_is_rejected():
    with pytest.raises(TypeError):
        run(judge_clauses("원문", services()))  # type: ignore[arg-type]


def test_rule_finding_wins_and_gets_only_in_scope_laws():
    judging = run(judge_clauses(CONTRACT, services()))
    merged = merge_judgments([finding("R05", 4)], judging)

    [rule_line, other] = merged.items
    assert (rule_line.line_no, rule_line.verdict, rule_line.rule_id) == (4, "caution", "R05")
    assert rule_line.reason == RULES["R05"].reason  # 규칙의 고정 문구
    assert [law.article_no for law in rule_line.laws] == ["10의4"]  # 등기 조문은 뺀다
    assert (other.line_no, other.verdict, other.reason, other.laws) == (5, "ok", "", ())


def test_medium_rule_is_check_and_high_wins_on_the_same_line():
    judging = ClauseJudging("ok")
    medium = merge_judgments([finding("R04", 4)], judging).items[0]
    assert medium.verdict == "check"
    both = merge_judgments([finding("R04", 4), finding("R05", 4)], judging).items[0]
    assert (both.verdict, both.rule_id) == ("caution", "R05")


def test_llm_check_uses_fixed_template_with_law_name():
    line = LineJudgment(
        1, 5, LINES[4], "check", "added_burden", (citation(RIGHTS),), phrase="간판을 바꿀 수 없다"
    )
    [judgment] = merge_judgments([], ClauseJudging("ok", (line,))).items

    assert judgment.verdict == "check" and judgment.rule_id is None
    template, points, question = REASON_TYPES["added_burden"]
    assert judgment.reason == template.format(law=f"{LAW} 제10의4조")
    assert (judgment.check_points, judgment.question) == (points, question)
    for word in ("위법", "불법", "무효"):  # 단정하지 않는다 (R9)
        assert word not in judgment.reason + judgment.question


def test_check_without_law_or_type_is_ok():
    for line in (
        LineJudgment(1, 5, LINES[4], "check", "added_burden", ()),
        LineJudgment(1, 5, LINES[4], "check", None, (citation(),)),
    ):
        assert merge_judgments([], ClauseJudging("ok", (line,))).items[0].verdict == "ok"


def test_llm_only_check_without_phrase_is_ok():
    """문제가 되는 구절을 짚지 못한 LLM 단독 판정은 사용자에게 이유를 보여 줄 수 없다 (SCRUM-371)."""
    line = LineJudgment(1, 5, LINES[4], "check", "added_burden", (citation(RIGHTS),), phrase=None)
    assert merge_judgments([], ClauseJudging("ok", (line,))).items[0].verdict == "ok"


@pytest.mark.parametrize(
    "text",
    [
        "구조·용도 철근콘크리트조 / 제2종근린생활시설 면적 148.7 m2",  # 건물 표시 줄
        "임차인은 권리금을 신규 임차인에게서 받는다.",  # R01–R08 이 맡는 주제 줄
    ],
)
def test_llm_only_check_on_non_clause_line_is_ok(text):
    line = LineJudgment(1, 5, text, "check", "unclear_scope", (citation(RIGHTS),), phrase="용도")
    assert merge_judgments([], ClauseJudging("ok", (line,))).items[0].verdict == "ok"


def test_failed_judging_keeps_rule_verdicts_without_laws():
    merged = merge_judgments([finding("R05", 4)], ClauseJudging("failed"))

    assert merged.status == "failed"
    assert [(j.line_no, j.verdict, j.laws) for j in merged.items] == [(4, "caution", ())]


def test_citing_only_laws_outside_the_rules_is_not_a_check():
    # 규칙 밖 주제의 조문(등기)만 인용하면 근거가 없는 것으로 본다. 권리금 줄과 인적사항 줄을 고르는 최악의 답
    overreach = [pick(2), pick(3), pick(4, ["A2"]), pick(6)]
    merged = merge_judgments([], run(judge_clauses(CONTRACT, services(overreach))))

    assert 2 not in {j.line_no for j in merged.items}  # 판정 대상이 아닌 줄
    assert [j.verdict for j in merged.items] == ["ok", "ok"]


def test_check_keeps_only_in_scope_laws():
    answer = [pick(5, ["A1", "A2"], "stricter_than_law") | {"phrase": "간판을 바꿀 수"}]
    judging = run(judge_clauses(CONTRACT, services(answer)))
    [judgment] = [j for j in merge_judgments([], judging).items if j.verdict == "check"]

    assert [law.article_no for law in judgment.laws] == ["10의4"]


# --- 핵심 구절 지목과 조문별 쉬운 설명 (SCRUM-268) ---

LINE5 = LINES[4]


def phrase_of(value):
    answer = [pick(5, ["A1"], "stricter_than_law") | {"phrase": value}]
    judging = run(judge_clauses(CONTRACT, services(answer)))
    return next(i for i in judging.items if i.line_no == 5).phrase


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("동의 없이", "동의 없이"),  # 줄에 그대로 있는 구절
        ("  간판을 바꿀 수  ", "간판을 바꿀 수"),  # 앞뒤 공백은 지운다
        ("동의없이", None),  # 줄에 없는 글(띄어쓰기를 바꾼 요약)
        (LINES[4], None),  # 줄 전체는 구절이 아니다
        ("임", None),  # 너무 짧다
        ("가" * 121, None),  # 너무 길다
        (None, None),
        (123, None),
    ],
)
def test_phrase_must_be_a_short_text_that_is_in_the_line(value, expected):
    assert phrase_of(value) == expected


def test_phrase_is_kept_on_llm_check_and_rule_lines_but_only_when_in_the_line():
    answer = [
        pick(5, ["A1"], "stricter_than_law") | {"phrase": "동의 없이"},
        pick(4, ["A1"], "unclear_scope") | {"phrase": "권리금을"},
    ]
    judging = run(judge_clauses(CONTRACT, services(answer)))

    merged = merge_judgments([finding("R05", 4)], judging)

    by_line = {j.line_no: j for j in merged.items}
    assert by_line[5].phrase == "동의 없이"
    # 4번 줄에서 구절을 지목했지만 그 줄에 없는 글이라 버린다
    assert by_line[4].phrase is None or by_line[4].phrase in by_line[4].evidence_text


def test_law_gets_plain_explanation_only_when_the_team_wrote_one():
    known = with_plain(citation(RIGHTS))
    unknown = with_plain(LawCitation("민법", "999", "", "d", "u"))

    assert known.plain and "권리금" in known.plain
    assert (known.law_name, known.article_no) == (LAW, "10의4")
    assert unknown.plain is None


def test_plain_explanations_are_in_rule_scope_short_and_not_conclusive():
    with PLAIN_PATH.open(encoding="utf-8") as file:
        rows = list(csv.DictReader(file))
    scope = {
        (row["law_name"], article_no(row["article"]))
        for row in csv.DictReader(SCOPE_PATH.open(encoding="utf-8"))
    }
    keys = [(row["law_name"], article_no(row["article"])) for row in rows]

    assert rows and len(keys) == len(set(keys))  # 중복이 없다
    assert set(keys) <= scope  # 규칙 주제 조문 목록(law_scope.csv)에 있는 조문만 쓴다
    for row in rows:
        plain = row["plain"]
        assert 10 <= len(plain) <= 90, plain
        assert plain.endswith("요") or plain.endswith("해요"), plain
        for word in ("위법", "불법", "무효", "반드시 무효", "처벌"):  # 단정하지 않는다 (R9)
            assert word not in plain
        assert row["status"].startswith("초안")  # 법률 검토 전 자료임을 표시한다


# --- 특약 개수: 조항 하나에 판정 하나 (SCRUM-383) ---

from ai_core.contract.clause_judge import Judgment, Judgments, group_by_clause, is_no_clause  # noqa: E402

COUNT_LINES = (
    "[특약사항]",
    "1. 임차인은 계약 종료 시 원상복구 비용을 임대인에게 지급한다.",
    "단, 비용은 임대인이 정한 업체의 견적과 같이 지급하기로 한다.",
    "보증금에서 먼저 공제할 수 있다.",
    "2. 해당없음",
    "3. 임차인은 간판을 임대인 동의 없이 바꿀 수 없다.",
    "제5조(권리금) 임대인은 권리금 회수를 방해하지 않는다.",
    "임차인이 주선한 임차인과의 계약을 거절하지 않는다.",
)
COUNT_CONTRACT = MaskedContract(pages=(MaskedPage(1, COUNT_LINES),), counts={})


def _item(line, verdict="ok"):
    return Judgment(
        1,
        line,
        COUNT_LINES[line - 1],
        verdict,
        None,
        None,
        "",
        (),
        "",
        (),
    )


def test_is_no_clause_matches_only_lines_saying_there_is_none():
    for text in ("해당없음", "2. 해당 없음", "특약: 없음", "[특약사항] 해당사항 없음", "N/A", "-"):
        assert is_no_clause(text), text
    for text in ("원상복구 의무는 없음을 원칙으로 한다", "임대인은 책임이 없다", "제5조(권리금)"):
        assert not is_no_clause(text), text


def test_continuation_lines_fold_into_their_clause_and_none_lines_drop():
    lines = (2, 3, 4, 5, 6, 7, 8)
    judgments = Judgments("ok", tuple(_item(n) for n in lines))

    grouped = group_by_clause(COUNT_CONTRACT, judgments)

    # 1. 항목(2~4줄), 3. 항목(6줄), 제5조 항목(7~8줄) = 3건. '해당없음'(5줄)은 센 건수에서 빠진다
    assert [i.line_no for i in grouped.items] == [2, 6, 7]
    assert "같이 지급하기로 한다" in grouped.items[0].evidence_text
    assert "공제할 수 있다" in grouped.items[0].evidence_text


def test_folded_clause_keeps_the_most_severe_line():
    judgments = Judgments("ok", (_item(2), _item(3, "check"), _item(4), _item(6)))

    grouped = group_by_clause(COUNT_CONTRACT, judgments)

    assert [(i.line_no, i.verdict) for i in grouped.items] == [(3, "check"), (6, "ok")]
    assert grouped.items[0].evidence_text == COUNT_LINES[2]  # 문제 줄의 글 그대로
