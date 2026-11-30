"""판례 판결요지 추출. 가상의 판결문 글로 확인한다."""

import hashlib
from datetime import date

import pytest

from ai_core.contract import law_case as lc

FULL = (
    "가상 판결\n【 판시사항 】\n쟁점\n【 판결요지 】\n[1] 가상의 법리는 이렇게 이어지 \n"
    "는 문장이다 ( 가상법 제1조 ). 원상회\n복 .\n[2] 둘째 요지 .\n【 참조조문 】\n가상법\n"
    "【 이유 】\n개별 사실관계\n"
)
HOLDING = "[1] 가상의 법리는 이렇게 이어지 는 문장이다 (가상법 제1조). 원상회복.\n[2] 둘째 요지."


def entry(**overrides):
    return {
        "name": "가상 판례",
        "file": "a.pdf",
        "decided_on": "2020-01-01",
        "articles": "가상법 1조",
        "caution": "가상 주의",
        "source": "가상 출처",
        "source_url": "https://example.test/",
        "pdf_sha256": "pdf",
        "text_sha256": hashlib.sha256(HOLDING.encode()).hexdigest(),
        "reviewed_by": "가상 검토자",
        "checked_on": "2026-11-30",
        **overrides,
    }


def test_only_holding_is_taken_and_line_end_space_is_kept():
    assert lc.holding_of(FULL) == HOLDING
    assert "사실관계" not in lc.holding_of(FULL)


def test_reviewed_case_is_verified_with_caution():
    (row,) = lc.case_rows([entry()], {"a.pdf": ("pdf", FULL)})

    assert (row["status"], row["caution"]) == ("대조 완료", "가상 주의")
    passed, _ = lc.check_manual([row], date(2026, 11, 30))
    assert passed == [row]


@pytest.mark.parametrize(
    ("overrides", "texts"),
    [
        ({"pdf_sha256": "other"}, {"a.pdf": ("pdf", FULL)}),
        ({"text_sha256": "other"}, {"a.pdf": ("pdf", FULL)}),
        ({}, {}),
        ({}, {"a.pdf": ("pdf", "요지가 없는 글")}),
    ],
)
def test_changed_or_missing_source_is_not_indexed(overrides, texts):
    rows = lc.case_rows([entry(**overrides)], texts)

    assert lc.check_manual(rows, date(2026, 11, 30))[0] == []


def test_committed_cases_have_caution_and_review():
    cases = lc.load_cases()

    assert len(cases) == 4
    for row in cases:
        assert row["caution"] and row["reviewed_by"] and row["checked_on"], row["name"]
