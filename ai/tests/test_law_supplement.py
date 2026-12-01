"""부칙의 적용 시점 항목 추출. 가상의 본문 HTML로 확인한다."""

import pytest

from ai_core.contract import law_supplement as ls


def group(label, *paragraphs, other_law=""):
    # 실제 화면처럼 속성값에 `<…>`가 들어 있다.
    note = f"({other_law})" if other_law else ""
    body = "".join(f'<p class="pty3_dep1">{p}</p>' for p in paragraphs)
    return (
        '<div class="pgroup"><p class="pty3">'
        f'<img alt="부칙<{label}>조문목록 없음" src="x.svg">'
        f"<a onclick=\"view('<{label}>')\"><span> 부      칙</span></a>"
        f'<span class="sfon">&lt;{label}&gt;</span> {note}</p>{body}</div>'
    )


def page(*groups):
    return (
        '<div><div><p class="pty3_dep1">제1조(적용례) 본칙은 읽지 않는다.</p></div>'
        f'<div id="arDivArea">{"".join(groups)}</div>'
        '<div><p class="pty3_dep1">제9조(적용례) 부칙 밖의 글.</p></div></div>'
    )


LABEL = "법률 제1호, 2020. 1. 1."
CLAUSE = "제2조(적용례) 제10조의 개정규정은 이 법 시행 후 체결하는 계약부터 적용한다."


def test_header_with_angle_brackets_in_attributes_is_read():
    (supplement,) = ls.parse_supplements(page(group(LABEL, CLAUSE)))

    assert supplement == {"label": LABEL, "other_law": "", "paragraphs": [CLAUSE]}


def test_amendment_by_another_law_is_skipped():
    html = page(group(LABEL, CLAUSE, other_law="가상은행법"))

    assert ls.parse_supplements(html)[0]["other_law"] == "(가상은행법)"
    assert ls.candidates(html, "가상법", {"10조"}) == []


def test_clauses_keep_their_paragraphs_and_old_numbering_style_splits():
    paragraphs = ["제1조(시행일) 공포한 날부터.", "제2조(경과조치) ① 첫 항", "② 둘째 항"]
    assert ls.split_clauses(paragraphs) == [
        "제1조(시행일) 공포한 날부터.",
        "제2조(경과조치) ① 첫 항\n② 둘째 항",
    ]
    assert len(ls.split_clauses(["①(시행일) 가.", "②(적용례) 나."])) == 2


@pytest.mark.parametrize(
    ("clause", "expected"),
    [
        (CLAUSE, True),
        ("제1조(시행일) 공포한 날부터 시행한다.", False),
        ("제1조(시행일) 시행한다. 다만, 제3조는 나중에 시행한다.", True),
        ("제3조(다른 법률의 개정) 가상법 제1조 중 적용한다.", False),
        ("이 법 시행 전의 행위는 종전의 규정에 따른다.", True),
    ],
)
def test_applicability_clause_selection(clause, expected):
    assert ls.is_applicability(clause) is expected


def test_references_skip_other_laws_and_parent_law_and_expand_ranges():
    clause = (
        "제2조(적용례) 「가상민법」 제3조 및 제4조에 따른 계약은 "
        "제10조부터 제10조의3까지를 적용한다."
    )
    refs, _ = ls.referenced(clause, {"3조", "4조", "10조", "10조의2", "11조"}, False)
    assert refs == ["10조", "10조의2"]

    decree = "제2조(적용례) 법 제3조에 따른 계약에는 제4조를 적용한다."
    assert ls.referenced(decree, {"3조", "4조"}, True)[0] == ["4조"]


def test_link_fails_when_source_text_changed():
    (row,) = ls.candidates(page(group(LABEL, CLAUSE)), "가상법", {"10조"})
    link = {
        "law_name": "가상법",
        "article": "10조",
        "supplement": LABEL,
        "text_sha256": row["text_sha256"],
    }

    assert ls.linked_clauses([link], [row])[0]["text"] == CLAUSE
    with pytest.raises(ValueError, match="원문 변경"):
        ls.linked_clauses([{**link, "text_sha256": "changed"}], [row])


def test_committed_links_point_to_scoped_articles():
    scope = ls.scoped_articles()
    links = ls.load_links()

    keys = [(r["law_name"], r["article"], r["supplement"]) for r in links]
    assert len(keys) == len(set(keys))
    for row in links:
        assert row["article"] in scope[row["law_name"]], row
        assert row["summary"] and row["reviewed_by"] and row["checked_on"]
