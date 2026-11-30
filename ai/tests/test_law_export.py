"""색인 입력 파일 만들기. 가상의 자료로 확인한다."""

import csv
import json
from datetime import date

import pytest

from ai_core.contract import law_export as le


def row(article="19조의2", law="가상법", status="대조 완료"):
    return {
        "law_name": law,
        "article": article,
        "title": "가상 제목",
        "text": f"제{article}(가상 제목) 가상의 본문.",
        "status": status,
        "effective_date": "2026-01-01",
        "source_url": "https://example.test/",
        "checked_on": "2026-11-30",
        "pages": [1],
    }


def link(article="19조의2", text="가상의 적용례.", summary="팀이 쓴 요약"):
    return {
        "law_name": "가상법",
        "article": article,
        "supplement": "법률 제1호",
        "text": text,
        "summary": summary,
    }


CAUTIONS = [
    {"law_name": "가상법", "article": "*", "caution": "법 전체 주의"},
    {"law_name": "가상법", "article": "19조의2", "caution": "조문 주의"},
]


def test_article_has_exactly_the_loader_fields_and_number_format():
    (article,), _ = le.build_articles({"가상법": {"19조의2"}}, [row()], [], [])

    assert tuple(article) == le.ARTICLE_FIELDS
    assert article["article_no"] == "19의2"
    assert all(isinstance(value, str) and value for value in article.values())


def test_supplement_source_text_is_appended_but_team_notes_are_not():
    links = [link(), link()]

    (article,), (condition,) = le.build_articles({"가상법": {"19조의2"}}, [row()], links, CAUTIONS)

    assert article["text"].endswith("[부칙 법률 제1호]\n가상의 적용례.")
    assert article["text"].count("[부칙") == 1
    assert "팀이 쓴 요약" not in article["text"]
    assert "주의" not in article["text"]
    assert condition["cautions"] == ["법 전체 주의", "조문 주의"]
    assert condition["supplements"][0]["summary"] == "팀이 쓴 요약"


def test_unscoped_article_is_not_exported_and_order_is_numeric():
    rows = [row("10조"), row("2조"), row("99조")]

    articles, _ = le.build_articles({"가상법": {"10조", "2조"}}, rows, [], [])

    assert [a["article_no"] for a in articles] == ["2", "10"]


@pytest.mark.parametrize("rows", [[row(status="대조 전")], []])
def test_any_unreviewed_or_missing_article_stops_export(rows):
    with pytest.raises(le.ExportError, match="대조하지 않았거나"):
        le.build_articles({"가상법": {"19조의2"}}, rows, [], [])


def test_condition_pointing_to_unknown_article_stops_export():
    wrong = [{"law_name": "가상법", "article": "77조", "caution": "x"}]

    with pytest.raises(le.ExportError, match="없는 조문"):
        le.build_articles({"가상법": {"19조의2"}}, [row()], [], wrong)


def extra(kind="case_law"):
    return {
        "kind": kind,
        "name": "가상",
        "text": "가상 글",
        "caution": "가상 주의",
        "articles": ["가상법 1조"],
        "effective_date": "2020-01-01",
        "source": "가상",
        "source_url": "https://example.test/",
        "checked_on": "2026-11-30",
        "reviewed_by": "가상",
        "scope": "일부",
        "law_name": "가상 시행령",
        "status": "대조 완료",
    }


def test_extras_keep_caution_and_annex_scope():
    case, annex = le.build_extras([extra()], [extra("annex")], (1, 1))

    assert case["caution"] == annex["caution"] == "가상 주의"
    assert annex["scope"] == "일부"
    assert "scope" not in case


def test_missing_case_or_annex_stops_export():
    with pytest.raises(le.ExportError, match="수가 기록과 다릅니다"):
        le.build_extras([], [extra("annex")], (1, 1))


def test_manifest_matches_written_files(tmp_path):
    manifest = le.write({"law_articles": [{"a": "가"}]}, tmp_path, date(2026, 11, 30))

    lines = (tmp_path / "law_articles.jsonl").read_text("utf-8").splitlines()
    assert [json.loads(line) for line in lines] == [{"a": "가"}]
    assert manifest["files"]["law_articles.jsonl"]["rows"] == 1


def test_committed_cautions_point_to_indexed_laws():
    scope = le.law_supplement.scoped_articles(le.INDEX_TIERS)
    with le.CAUTIONS_PATH.open(encoding="utf-8") as f:
        cautions = list(csv.DictReader(f))

    for entry in cautions:
        assert entry["law_name"] in scope and entry["caution"], entry
        assert entry["article"] == "*" or entry["article"] in scope[entry["law_name"]], entry
