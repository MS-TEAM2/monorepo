"""법령 PDF 추출·검사. 가상의 법령 글로 확인한다."""

from datetime import date

import pytest

from ai_core.contract import law_pdf as lp
from ai_core.contract.law_collect import Target

TODAY = date(2026, 11, 30)
NAME = "가상 임대차법"
TARGET = Target("가상법", NAME, "")
HEADER = "법제처    1    국가법령정보센터"


def pages(*bodies, effective="2026. 1. 1."):
    first = (
        f"{NAME}\n[시행 {effective}] [법률 제1호, 2025. 1. 1., 일부개정]\n담당 부서 02-000-0000\n"
    )
    return [
        f"{HEADER}\n{NAME}\n" + (first if index == 0 else "") + body
        for index, body in enumerate(bodies)
    ]


def check(*bodies, spacing_lines=(), **kwargs):
    doc = lp.parse_document(pages(*bodies, **kwargs))
    passed, rejected = lp.check_pdf_law(TARGET, doc, lp.Spacing(spacing_lines), TODAY)
    return {r["article"]: r for r in passed}, [(r["article"], r["reason"]) for r in rejected]


def test_page_header_supplement_and_notes_are_not_in_the_text():
    passed, rejected = check(
        "제1조(목적) 가상의 첫 줄이고\n",
        "둘째 쪽에서 끝난다.\n[전문개정 2020. 1. 1.]\n"
        "부칙 <제1호,2025. 1. 1.>\n제1조(시행일) 이 법은 공포한 날부터 시행한다.\n",
    )

    assert rejected == []
    article = passed["1조"]
    assert article["pages"] == [1, 2]
    assert "국가법령정보센터" not in article["text"]
    assert NAME not in article["text"]
    assert "시행한다" not in article["text"]
    assert article["notes"] == ["[전문개정 2020. 1. 1.]"]
    assert (article["title"], article["effective_date"]) == ("목적", "2026-01-01")


def test_wrapped_page_header_is_removed():
    texts = [
        p.replace("국가법령정보센터", "국가법령정보센\n터") for p in pages("제1조(목적) 본문.\n")
    ]

    doc = lp.parse_document(texts)

    assert doc.name == NAME
    assert not any(line in ("터", NAME + "터") for _, line in doc.body)


def test_chapter_headings_are_dropped_even_when_wrapped():
    passed, _ = check(
        "제1조(목적) 가상의 본문이다.\n"
        "제2장 법정이율에 관한 특례 <개정 2009. 11. \n2.>\n"
        "제1절 총칙\n제1항 협의상 파양 <개정 2012. 2. 10.>\n"
        "제2조(정의) 가상의 정의다.\n"
    )

    assert passed["1조"]["text"] == "제1조(목적) 가상의 본문이다."
    assert list(passed) == ["1조", "2조"]


@pytest.mark.parametrize(
    "last_line",
    ["제3장의 규정을 준용한다.", "제3절 내지 제5절을 준용한다.", "제1항 및 제2항을 준용한다."],
)
def test_reference_at_line_start_before_next_article_is_kept(last_line):
    passed, _ = check(f"제1조(준용) 이 경우에는\n{last_line}\n제2조(정의) 가상의 정의다.\n")

    assert passed["1조"]["text"].replace(" ", "").endswith(last_line.replace(" ", ""))


def test_reference_to_article_at_line_start_does_not_split():
    passed, _ = check("제1조(목적) 이 법에서는\n제9조 또는 제10조를 따른다.\n")

    assert list(passed) == ["1조"]
    assert "제10조를 따른다." in passed["1조"]["text"]


def test_moved_article_placeholder_is_not_joined_to_previous_article():
    passed, rejected = check(
        "제1조(목적) 가상의 본문이다.\n제1조의2\n[종전 제1조의2는 제9조로 이동 <2020. 1. 1.>]\n"
        "제2조(정의) 가상의 정의다.\n"
    )

    assert passed["1조"]["text"] == "제1조(목적) 가상의 본문이다."
    assert passed["1조"]["notes"] == []
    assert rejected == [("1조의2", "옮겨진 조문")]


def test_future_version_is_dropped_and_current_one_is_kept():
    passed, rejected = check(
        "제1조(목적) 현행 본문이다.\n제1조(목적) 예정 본문이다.\n"
        "[시행일: 2027. 1. 1.] 제1조\n"
        "제2조(신설) 새 조문이다.\n[시행일: 2027. 1. 1.] 제2조\n"
    )

    assert list(passed) == ["1조"]
    assert "현행 본문" in passed["1조"]["text"]
    assert rejected == [("1조", "시행 예정본"), ("2조", "시행 예정본")]


@pytest.mark.parametrize(
    ("body", "reason"),
    [
        ("제1조 삭제 <2020. 1. 1.>\n", "삭제된 조문"),
        ("제1조(목적)\n", "본문 없음"),
        ("제1조(목적) 본문.\n[시행일: 2025. 1. 1.] 제1조제2항\n", "조문 시행일 확정 불가"),
        ("제1조(목적) 본문.\n[시행일: 2025. 1. 1.] 제7조\n", "조문 시행일 확정 불가"),
        (
            "제1조(목적) 본문.\n[단순위헌, 2020헌가1, 2024. 4. 25.\n이 조는 위헌이다]\n",
            "헌법재판소 결정 표기",
        ),
    ],
)
def test_failed_article_is_not_a_candidate(body, reason):
    passed, rejected = check(body)

    assert passed == {}
    assert rejected == [("1조", reason)]


def test_duplicate_drops_both_and_out_of_order_is_dropped():
    passed, rejected = check("제1조(가) 본문.\n제1조(가) 다른 본문.\n")
    assert passed == {}
    assert rejected == [("1조", "조문번호 중복")]

    passed, rejected = check("제5조(가) 본문.\n제3조(나) 본문.\n")
    assert list(passed) == ["5조"]
    assert rejected == [("3조", "조문 순서 이상")]


@pytest.mark.parametrize(
    ("effective", "reason"),
    [("2027. 1. 1.", "법령 시행일이 확인일 이후"), ("2026. 13. 1.", "법령 시행일 없음·형식 오류")],
)
def test_law_date_is_checked(effective, reason):
    passed, rejected = check("제1조(목적) 본문.\n", effective=effective)

    assert passed == {}
    assert rejected == [("1조", reason)]


def test_line_joining_uses_evidence_from_other_lines():
    evidence = [
        "앞말 계약갱신을 뒷말",
        "앞말 위원회의 위원은 뒷말",
    ]
    spacing = lp.Spacing(evidence)

    assert spacing.join("사이에 계약갱신", "을 요구한다") == ("사이에 계약갱신을 요구한다", False)
    assert spacing.join("조정 위원회의", "위원은 따른다") == ("조정 위원회의 위원은 따른다", False)
    assert spacing.join("처음 보는", "낱말") == ("처음 보는낱말", True)


def test_recorded_spacing_fix_overrides_evidence_only_for_that_law():
    evidence = ["앞말 계약갱신을 뒷말"]
    rows = [{"law_name": NAME, "left": "계약갱신", "right": "을", "space": "yes"}]

    assert lp.Spacing(evidence, lp.law_fixes(rows, NAME)).join("계약갱신", "을") == (
        "계약갱신 을",
        False,
    )
    assert lp.Spacing(evidence, lp.law_fixes(rows, "다른 법")).join("계약갱신", "을") == (
        "계약갱신을",
        False,
    )


def test_committed_spacing_file_is_valid():
    rows = lp.load_reviews(lp.SPACING_PATH)

    for law_name in {r["law_name"] for r in rows}:
        assert len(lp.law_fixes(rows, law_name)) == sum(r["law_name"] == law_name for r in rows)


def test_item_without_space_before_bracket_starts_a_line_but_wrapped_date_does_not():
    lines = ["제1조(가) 다음 각 호다. 2020.", "1.「가상법」에 따른 것", "<개정 2016. 5.", "29.>"]

    text, _ = lp.join_lines(lines, lp.Spacing([]))

    assert text.split("\n")[1].startswith("1.「가상법」")
    assert len(text.split("\n")) == 2


def test_items_start_new_lines_but_cut_sentence_ending_does_not():
    spacing = lp.Spacing([])
    lines = ["제1조(가) 다음과 같", "다. 다만 예외가 있다.", "1. 첫 호", "가. 첫 목", "나. 둘째 목"]

    text, _ = lp.join_lines(lines, spacing)

    assert text.split("\n") == [
        "제1조(가) 다음과 같다. 다만 예외가 있다.",
        "1. 첫 호",
        "가. 첫 목",
        "나. 둘째 목",
    ]


def test_detail_levels_start_their_own_lines():
    lines = ["제1조(가) 다음이다.", "1) 지상 1층", "(2) 하나의 건축물"]

    assert lp.join_lines(lines, lp.Spacing([]))[0].split("\n") == lines


def documents(body="제1조(목적) 가상의 본문이다.\n"):
    texts = pages(body)
    return [(lp.parse_document(texts), "pdf-hash", texts)]


def review(**overrides):
    return {
        "law_name": NAME,
        "article": "1조",
        "pdf_sha256": "pdf-hash",
        "text_sha256": lp.text_hash("제1조(목적) 가상의 본문이다."),
        "reviewed_by": "가상 검토자",
        "checked_on": "2026-11-30",
        **overrides,
    }


def test_unreviewed_article_is_not_indexed():
    candidates, indexed, _, report = lp.extract(documents(), [TARGET], [], TODAY)

    assert [r["status"] for r in candidates] == ["대조 전"]
    assert indexed == []
    assert (report["passed_checks"], report["reviewed"], report["unreviewed"]) == (1, 0, 1)


def test_reviewed_article_is_indexed():
    _, indexed, _, _ = lp.extract(documents(), [TARGET], [review()], TODAY)

    assert [(r["name"], r["status"]) for r in indexed] == [("가상법 1조", "대조 완료")]


@pytest.mark.parametrize(
    "changed", [{"pdf_sha256": "other"}, {"text_sha256": "other"}, {"checked_on": ""}]
)
def test_changed_source_or_incomplete_review_is_not_indexed(changed):
    _, indexed, _, _ = lp.extract(documents(), [TARGET], [review(**changed)], TODAY)

    assert indexed == []


def test_unrelated_pdf_does_not_change_extracted_text():
    target_docs = documents("제1조(목적) 처음 보는\n낱말이다.\n")
    other = [p.replace(NAME, "다른 법") + "앞 처음 보는 낱말이다. 뒤\n" for p in pages("")]
    extra = [(lp.parse_document(other), "other-hash", other)]

    alone, _, _, _ = lp.extract(target_docs, [TARGET], [], TODAY)
    together, _, _, _ = lp.extract(target_docs + extra, [TARGET], [], TODAY)

    assert [r["text"] for r in together] == [r["text"] for r in alone]


def test_missing_pdf_is_reported():
    _, _, _, report = lp.extract([], [TARGET], [], TODAY)

    assert report["failed_laws"] == [{"law_name": NAME, "reason": "PDF 0개 (1개여야 함)"}]


def test_document_without_law_header_is_skipped():
    assert lp.parse_document(["대법원 판결\n이유"]) is None


def test_committed_review_file_is_readable():
    assert all(row["reviewed_by"] and row["checked_on"] for row in lp.load_reviews())
