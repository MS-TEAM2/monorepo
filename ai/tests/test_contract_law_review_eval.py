import asyncio
import json

import pytest

from ai_core.contract import extract, law_review_eval, risk
from ai_core.contract.extract_fake import FakeLlmClient
from ai_core.contract.law_review import LawServices
from ai_core.contract.law_review_eval import evaluate, load_contracts, main
from ai_core.contract.law_search import LawArticle, LawHit
from ai_core.contract.law_search_fake import FakeEmbedder, FakeLawSearcher

HEADER = "contract_id,line_no,clause_id,label,text,topic,articles\n"
# 가짜 조항. 평가 자료가 아니다.
ROWS = (
    "L1,1,P1,positive,가짜 조항 하나이다,t,가상법|1\n"
    "L1,2,P2,positive,가짜 조항 둘이다,t,가상법|9\n"
    "L1,3,P3,positive,가짜 원상복구 조항 셋이다,t,가상법|1\n"
    "L1,4,P4,positive,가짜 조항 넷이다,t,가상법|1\n"
    "L1,5,N1,negative,가짜 조항 다섯이다,,\n"
    "L1,6,N2,negative,가짜 원상복구 조항 여섯이다,,\n"
)


def data(tmp_path, rows=ROWS):
    path = tmp_path / "clauses.csv"
    path.write_text(HEADER + rows, encoding="utf-8")
    return path


def services(law_lines, *, rule_lines=(), searcher=None, core_error=False):
    def answer(system: str, user: str) -> str:
        if system == extract.SYSTEM_PROMPT:
            return "not json" if core_error else json.dumps({"terms": {}})
        if system == risk.SYSTEM_PROMPT:
            findings = [
                {"rule_id": "R02", "page": 1, "line": line, "confidence": 0.9}
                for line in rule_lines
            ]
            return json.dumps({"findings": findings})
        return json.dumps({"items": [{"page": 1, "line": n, "laws": ["A1"]} for n in law_lines]})

    llm = FakeLlmClient(answer)
    article = LawArticle("가상법", "1", "가상", "가상 본문", "2026-01-01", "https://x.invalid", "")
    searcher = searcher or FakeLawSearcher({"": [LawHit(article, 1.0)]})
    return llm, LawServices(FakeEmbedder(), searcher, llm)


async def no_sleep(seconds: float) -> None:
    return None


def run(tmp_path, llm, laws, repeats=1):
    contracts = load_contracts(data(tmp_path))
    return asyncio.run(evaluate(contracts, llm, laws, repeats=repeats, sleep=no_sleep))


def test_counts_hits_covered_missed_and_false_items(tmp_path):
    # 줄 1: 인정 조문을 인용한 hit, 2: 다른 조문을 인용한 hit, 3: 규칙이 잡음, 4: 놓침
    # 줄 5: 잘못 낸 항목, 6: 규칙이 잘못 잡아 추가 확인에서 빠짐
    llm, laws = services((1, 2, 5, 6), rule_lines=(3, 6))

    total = run(tmp_path, llm, laws)["total"]

    assert {key: total[key] for key in law_review_eval.COUNT_KEYS} == {
        "positive": 4,
        "negative": 2,
        "hit": 2,
        "hit_expected_law": 1,
        "covered_by_rules": 1,
        "missed": 1,
        "false_items": 1,
        "rule_lines_on_negative": 1,
    }
    assert total["recall"] == pytest.approx(2 / 3)
    assert total["precision"] == pytest.approx(2 / 3)


def test_retrieval_counts_expected_article_in_top_and_prompt(tmp_path):
    llm, laws = services(())

    retrieval = run(tmp_path, llm, laws)["retrieval"]

    assert retrieval == {"positive": 4, "in_top": 3, "in_prompt": 3}


def test_retrieved_article_over_prompt_limit_is_not_in_prompt(tmp_path, monkeypatch):
    monkeypatch.setattr("ai_core.contract.law_review.MAX_LAW_CHARS", 1)
    llm, laws = services(())

    retrieval = run(tmp_path, llm, laws)["retrieval"]

    assert retrieval == {"positive": 4, "in_top": 3, "in_prompt": 0}


def test_core_failure_is_not_scored(tmp_path):
    llm, laws = services((1,), core_error=True)

    total = run(tmp_path, llm, laws, repeats=2)["total"]

    assert (total["attempts"], total["core_failed"], total["scored"]) == (2, 2, 0)
    assert (total["positive"], total["recall"], total["precision"]) == (0, None, None)


def test_law_failure_is_not_scored_as_missed(tmp_path):
    contracts = load_contracts(data(tmp_path))
    llm, laws = services((1,), searcher=FakeLawSearcher(error=RuntimeError()))
    result = asyncio.run(law_review_eval.run_contract(contracts[0], llm, laws))

    total = law_review_eval.summarize([(contracts[0], result)])

    assert (total["law_failed"], total["scored"], total["missed"]) == (1, 0, 0)


@pytest.mark.parametrize(
    "rows",
    [
        "L1,1,P1,positive,글,t,\n",
        "L1,1,N1,negative,글,,가상법|1\n",
        "L1,1,P1,positive,글,t,가상법\n",
        "L1,2,N1,negative,글,,\n",
        "L1,1,N1,negative,글,,\nL1,2,N1,negative,글,,\n",
        "L1,1,N1,maybe,글,,\n",
        "",
    ],
)
def test_bad_gold_is_rejected(tmp_path, rows):
    with pytest.raises(ValueError):
        load_contracts(data(tmp_path, rows))


def test_main_requires_frozen_and_never_overwrites(tmp_path):
    out = tmp_path / "result.json"
    out.write_text("{}", encoding="utf-8")
    for argv in ([], ["--frozen", "--out", str(out)]):
        with pytest.raises(SystemExit):
            main(argv)
    assert out.read_text(encoding="utf-8") == "{}"
