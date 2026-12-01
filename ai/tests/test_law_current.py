"""색인 조문의 현행 확인. 가상의 본문으로 확인한다."""

from datetime import date

import pytest

from ai_core.contract import law_current as lc
from ai_core.contract.law_pdf import text_hash

TODAY = date(2026, 12, 1)
KEY = ("가상법", "1조")
PDF_TEXT = "제1조(목적) ① “갑”은 해야 한다. <개정 2020. 1. 2., 2021. 3. 4.>\n1. 가·나"
API_TEXT = '제1조(목적)\n① "갑"은 해야 한다.<개정 2020.1.2, 2021.3.4>\n1. 가ㆍ나'


def pdf_row(**overrides):
    row = {
        "law_name": KEY[0],
        "article": KEY[1],
        "title": "목적",
        "text": PDF_TEXT,
        "status": "대조 완료",
        "effective_date": "2026-01-01",
        "source_url": "https://example.test/",
        "checked_on": "2026-11-30",
    }
    return {**row, **overrides}


def api(text=API_TEXT, **overrides):
    row = {
        "title": "목적",
        "text": text,
        "law_effective_date": "2026-01-01",
        "source_url": "https://example.test/",
        "checked_on": "2026-12-01",
    }
    return {KEY: {**row, **overrides}}


def run(rows=None, current=None, overrides=(), today=TODAY, **kwargs):
    rows = [pdf_row()] if rows is None else rows
    current = api() if current is None else current
    return lc.current_rows([KEY], rows, current, list(overrides), today, **kwargs)


def test_notation_differences_are_allowed_and_pdf_row_is_kept():
    assert lc.differences(PDF_TEXT, API_TEXT) == (True, set())
    assert run() == [pdf_row()]


@pytest.mark.parametrize(
    ("changed", "message"),
    [
        (API_TEXT.replace("해야 한다", "할 수 있다"), "본문이 API 현행본과 다름"),
        (API_TEXT.replace("2021.3.4", "2021.3.4, 2026.8.11"), "본문이 API 현행본과 다름"),
        (API_TEXT + "\n② 새 항", "본문이 API 현행본과 다름"),
        (API_TEXT.replace("해야 한다", "해야한다"), "띄어쓰기가"),
    ],
)
def test_other_text_stops_the_index(changed, message):
    with pytest.raises(lc.CurrencyError, match=message):
        run(current=api(changed))


def test_only_listed_spacing_difference_is_allowed():
    changed = api(API_TEXT.replace("해야 한다", "해야한다"))

    assert run(current=changed, spacing_exceptions={KEY: {("은해야", "한다.")}})


@pytest.mark.parametrize(
    ("kwargs", "message"),
    [
        ({"current": {}}, "최근 API 결과가 없음"),
        ({"current": api(checked_on="2026-11-23")}, "최근 API 결과가 없음"),
        ({"current": api(checked_on="2026-12-02")}, "최근 API 결과가 없음"),
        ({"current": api(checked_on="")}, "최근 API 결과가 없음"),
        ({"rows": []}, "대조하지 않았거나"),
        ({"rows": [pdf_row(status="대조 전")]}, "대조하지 않았거나"),
        ({"current": api(law_effective_date="2025-01-01")}, "법령 시행일이"),
    ],
)
def test_unconfirmed_article_stops_the_index(kwargs, message):
    with pytest.raises(lc.CurrencyError, match=message):
        run(**kwargs)


def override(**changes):
    row = {
        "law_name": KEY[0],
        "article": KEY[1],
        "text_sha256": text_hash(API_TEXT),
        "checked_on": "2026-12-01",
        "expires_on": "2027-02-11",
    }
    return {**row, **changes}


def test_override_uses_api_text_instead_of_the_pdf_text():
    future = pdf_row(text="제1조(목적) 시행 전 본문.", status="대조 전")

    (row,) = run(rows=[future], overrides=[override()])

    assert row["text"] == API_TEXT
    assert row["status"] == "대조 완료"


@pytest.mark.parametrize(
    ("record", "today", "message"),
    [
        (override(text_sha256="0" * 64), TODAY, "대체 기록과 다름"),
        (override(expires_on="2026-11-30"), TODAY, "기한이 지남"),
        (override(article="9조"), TODAY, "색인 대상이 아닌"),
    ],
)
def test_stale_override_stops_the_index(record, today, message):
    with pytest.raises(lc.CurrencyError, match=message):
        run(overrides=[record], today=today)


def test_committed_overrides_have_required_fields():
    for row in lc.load_overrides():
        assert all(row.values()), row
        assert len(row["text_sha256"]) == 64
        assert date.fromisoformat(row["expires_on"]) > date.fromisoformat(row["checked_on"])
