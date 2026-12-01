"""대조한 별표 검사. 가상의 별표 글로 확인한다."""

import hashlib
from datetime import date

import pytest

from ai_core.contract import law_annex as la

PAGES = ["1. 첫 호\n가. 가상의 본문이 이어지\n는 줄\n2\n2. 둘째 호\n나. 다른 본문\n3. 셋째 호\n"]


@pytest.mark.parametrize(
    ("text", "check", "sections", "expected"),
    [
        ("1. 첫 호\n가. 가상의 본문이 이어지는 줄", "이어짐", r"1\.::2\.\s", True),
        ("1. 첫 호\n가. 가상의 본문이 줄", "이어짐", r"1\.::2\.\s", False),
        ("1. 첫 호\n가. 가상의 본문이 이어지는 줄", "이어짐", r"9\.::2\.\s", False),
        ("1. 첫 호 | 가. 가상의 본문이 이어지는 줄 2. 둘째 호 나. 다른 본문 3. 셋째 호",
         "글자수", "", True),
        ("1. 첫 호 가. 가상의 본문", "글자수", "", False),
        ("무엇이든", "알 수 없는 검사", "", False),
    ],
)  # fmt: skip
def test_text_must_match_pdf(text, check, sections, expected):
    assert la.matches_pdf(text, PAGES, check, sections) is expected


def test_page_number_lines_are_ignored():
    assert "2" not in la.pdf_lines(PAGES)


def entry(text, **overrides):
    return {
        "name": "가상 별표",
        "law_name": "가상 시행령",
        "articles": "가상령 1조",
        "check": "이어짐",
        "sections": r"1\.::3\.\s",
        "effective_date": "2020-01-01",
        "scope": "1·2호",
        "caution": "가상 주의",
        "pdf_sha256": "pdf",
        "text_sha256": hashlib.sha256(text.encode()).hexdigest(),
        "reviewed_by": "가상 검토자",
        "checked_on": "2026-11-30",
        **overrides,
    }


TEXT = "1. 첫 호\n가. 가상의 본문이 이어지는 줄\n2. 둘째 호\n나. 다른 본문\n"


def test_reviewed_annex_is_indexed_with_caution_and_scope():
    row = la.annex_row(entry(TEXT), TEXT, "pdf", PAGES)

    assert (row["status"], row["caution"], row["scope"]) == ("대조 완료", "가상 주의", "1·2호")
    assert la.check_manual([row], date(2026, 11, 30))[0] == [row]


@pytest.mark.parametrize(
    ("overrides", "pdf"), [({"pdf_sha256": "x"}, "pdf"), ({"text_sha256": "x"}, "pdf"), ({}, "x")]
)
def test_changed_source_or_text_is_not_indexed(overrides, pdf):
    row = la.annex_row(entry(TEXT, **overrides), TEXT, pdf, PAGES)

    assert row["status"] == "대조 전"


def test_committed_texts_match_recorded_hashes():
    for row in la.load_annexes():
        text = (la.ANNEX_DIR / f"{row['id']}.txt").read_text(encoding="utf-8")
        assert hashlib.sha256(text.encode()).hexdigest() == row["text_sha256"], row["id"]
        assert row["caution"] and row["scope"] and row["reviewed_by"], row["id"]
