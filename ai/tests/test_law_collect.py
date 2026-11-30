"""법령 수집·검사. 응답은 가짜다. 실제 JSON 구조와 같은지는 실제 호출로 확인해야 한다."""

import json
import traceback
import urllib.error
from datetime import date

import pytest

from ai_core.contract import law_collect as lc

TODAY = date(2026, 11, 30)
OC = "secret-oc-value"
NAME = "가상 임대차법"
TARGET = lc.Target("가상법", NAME, "")


def unit(number=1, branch=None, **overrides):
    label = f"제{number}조" + (f"의{branch}" if branch else "")
    row = {
        "조문번호": str(number),
        "조문여부": "조문",
        "조문제목": "목적",
        "조문시행일자": "20260101",
        "조문내용": f"{label}(목적) 가상의 본문이다.",
    }
    if branch:
        row["조문가지번호"] = str(branch)
    return {**row, **overrides}


def law(*units, name=NAME, effective="20260101"):
    return {
        "기본정보": {"법령명_한글": name, "시행일자": effective},
        "조문": {"조문단위": list(units)},
    }


def reasons(rejected):
    return {row["article"]: row["reason"] for row in rejected}


def test_valid_article_keeps_text_source_and_dates():
    passed, rejected = lc.check_law(TARGET, law(unit()), TODAY)

    assert rejected == []
    (article,) = passed
    assert article["article"] == "1조"
    assert article["source"] == "법제처 국가법령정보센터"
    assert article["checked_on"] == "2026-11-30"
    assert article["law_effective_date"] == "2026-01-01"


def test_paragraph_item_and_subitem_text_is_joined_in_order():
    row = unit(
        조문내용="제1조(목적)",
        항={
            "항내용": "① 첫 항",
            "호": [{"호내용": "1. 첫 호", "목": {"목내용": [["가. 첫 목", "이어지는 줄"]]}}],
        },
    )

    passed, rejected = lc.check_law(TARGET, law(row), TODAY)

    assert rejected == []
    assert passed[0]["text"] == "제1조(목적)\n① 첫 항\n1. 첫 호\n가. 첫 목\n이어지는 줄"


@pytest.mark.parametrize(
    ("overrides", "reason"),
    [
        ({"조문내용": "제2조(목적) 다른 조문"}, "조문번호가 본문과 다름"),
        ({"조문내용": "번호 없는 본문"}, "조문번호가 본문과 다름"),
        ({"조문내용": "제1조 삭제 <2020. 1. 1.>"}, "삭제된 조문"),
        ({"조문내용": "제1조(목적)"}, "본문 없음"),
        ({"조문시행일자": ""}, "조문 시행일 없음·형식 오류"),
        ({"조문시행일자": "20261399"}, "조문 시행일 없음·형식 오류"),
        ({"조문시행일자": "20261201"}, "조문 시행일이 확인일 이후"),
    ],
)
def test_failed_article_is_not_indexed(overrides, reason):
    passed, rejected = lc.check_law(TARGET, law(unit(**overrides)), TODAY)

    assert passed == []
    assert reasons(rejected) == {"1조": reason}


def test_article_without_number_is_not_indexed():
    passed, rejected = lc.check_law(TARGET, law(unit(조문번호=None)), TODAY)

    assert passed == []
    assert reasons(rejected) == {"?": "조문번호 없음·형식 오류"}


@pytest.mark.parametrize(
    ("kwargs", "reason"),
    [
        ({"name": "가상 임대차법 시행령"}, "법령명 불일치"),
        ({"effective": None}, "법령 시행일 없음·형식 오류"),
        ({"effective": "20270101"}, "법령 시행일이 확인일 이후"),
    ],
)
def test_failed_law_drops_every_article(kwargs, reason):
    passed, rejected = lc.check_law(TARGET, law(unit(1), unit(2), **kwargs), TODAY)

    assert passed == []
    assert reasons(rejected) == {"1조": reason, "2조": reason}


def test_duplicate_number_drops_both():
    passed, rejected = lc.check_law(TARGET, law(unit(), unit()), TODAY)

    assert passed == []
    assert reasons(rejected) == {"1조": "조문번호 중복"}


def test_chapter_heading_is_neither_indexed_nor_rejected():
    heading = unit(조문여부="전문", 조문내용="제1장 총칙")

    passed, rejected = lc.check_law(TARGET, law(heading, unit()), TODAY)

    assert [a["article"] for a in passed] == ["1조"]
    assert rejected == []


def test_only_listed_articles_are_taken_and_missing_ones_are_reported():
    target = lc.Target("가상법", NAME, "3;10-12;20의2")
    units = [unit(3), unit(3, 2), unit(10), unit(10, 4), unit(13), unit(20)]

    passed, rejected = lc.check_law(target, law(*units), TODAY)

    assert [a["article"] for a in passed] == ["3조", "10조", "10조의4"]
    assert reasons(rejected) == {"12조": "응답에 없음", "20조의2": "응답에 없음"}


def test_manual_rows_need_verification_and_dates():
    good = {
        "kind": "case_law",
        "name": "가상 판례",
        "text": "가상의 판결문",
        "source": "법제처 국가법령정보센터",
        "source_url": "https://www.law.go.kr/",
        "effective_date": "2020-01-01",
        "checked_on": "2026-11-30",
        "status": "대조 완료",
    }
    rows = [
        good,
        {**good, "name": "대조 전", "status": "미사용"},
        {**good, "name": "본문 없음", "text": " "},
        {**good, "name": "대조일 없음", "checked_on": ""},
        {**good, "name": "미래", "effective_date": "2027-01-01"},
    ]

    passed, rejected = lc.check_manual(rows, TODAY)

    assert passed == [good]
    assert [r["name"] for r in rejected] == ["대조 전", "본문 없음", "대조일 없음", "미래"]


def test_table_differences_are_reported():
    passed, _ = lc.check_law(TARGET, law(unit(1)), TODAY)
    row = {"kind": "statute", "status": "대조 완료", "effective_date": "2025-01-01"}
    table = [
        {**row, "name": "가상법 1조", "title": "다른 제목"},
        {**row, "name": "가상법 2조", "title": "목적"},
    ]

    assert lc.compare_with_table(passed, table) == [
        {"name": "가상법 1조", "difference": "조문 제목 다름"},
        {"name": "가상법 1조", "difference": "법령 시행일 다름"},
        {"name": "가상법 2조", "difference": "색인 대상에 없음"},
    ]


class FakeApi:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.urls = []
        self.referers = []

    def __call__(self, request, timeout):
        self.urls.append(request.full_url)
        self.referers.append(request.get_header("Referer"))
        return json.dumps(self.responses.pop(0)).encode()


def search_result(*names):
    return {
        "LawSearch": {"law": [{"법령명한글": n, "법령ID": str(i)} for i, n in enumerate(names, 1)]}
    }


def test_collect_uses_https_exact_name_and_waits_between_calls():
    api = FakeApi(search_result(NAME + " 시행령", NAME), {"법령": law(unit())})
    waits = []
    client = lc.LawClient(OC, opener=api, sleep=waits.append)

    articles, rejected, report = lc.collect(client, [TARGET], TODAY, manual=[], table=[])

    assert all(url.startswith("https://www.law.go.kr/DRF/") for url in api.urls)
    assert "ID=2" in api.urls[1]
    assert waits == [lc.INTERVAL_SECONDS]
    assert (report["collected_laws"], report["articles"], report["failed_laws"]) == (1, 1, [])
    assert OC not in json.dumps([articles, rejected, report])


def test_collect_reports_law_without_exact_match():
    client = lc.LawClient(OC, opener=FakeApi(search_result("비슷한 법")), sleep=lambda _: None)

    articles, _, report = lc.collect(client, [TARGET], TODAY, manual=[], table=[])

    assert articles == []
    assert report["failed_laws"] == [NAME]


@pytest.mark.parametrize(
    ("referer", "sent"),
    [("", None), ("https://example.test/", "https://example.test/")],
)
def test_referer_is_sent_only_when_given(referer, sent):
    api = FakeApi(search_result(NAME))

    lc.LawClient(OC, referer=referer, opener=api).get("lawSearch.do", target="eflaw")

    assert api.referers == [sent]


def failing_opener(request, timeout):
    url = request.full_url
    raise urllib.error.HTTPError(url, 500, f"error {url}", None, None)


@pytest.mark.parametrize(
    "opener",
    [
        failing_opener,
        lambda request, timeout: f"<html>{request.full_url}</html>".encode(),
        lambda request, timeout: json.dumps({"result": "검증 실패", "msg": OC}).encode(),
    ],
)
def test_errors_do_not_expose_oc(opener):
    client = lc.LawClient(OC, opener=opener)

    with pytest.raises(lc.LawApiError) as caught:
        client.get("lawSearch.do", target="eflaw")

    printed = "".join(traceback.format_exception(caught.value))
    assert OC not in printed


def test_redirect_is_not_followed():
    assert lc._NoRedirect().redirect_request(None, None, 302, "", {}, "http://x") is None


def test_targets_cover_every_statute_in_the_verified_table():
    targets = {t.short_name: t for t in lc.load_targets()}
    with (lc.HERE / "legal_articles.csv").open(encoding="utf-8") as f:
        rows = [r for r in lc.csv.DictReader(f)]
    for row in rows:
        if row["kind"] != "statute" or row["status"] != "대조 완료":
            continue
        short, _, label = row["name"].rpartition(" ")
        number, _, branch = label.partition("조")
        if short == "주택임대차보호법":  # 상가에 적용되지 않아 색인하지 않는다
            continue
        assert targets[short].wants(int(number), int(branch.removeprefix("의") or 0)), row["name"]


def test_main_without_oc_writes_nothing(monkeypatch, tmp_path, capsys):
    monkeypatch.delenv(lc.OC_ENV, raising=False)

    assert lc.main(["--out", str(tmp_path / "laws")]) == 2
    assert not (tmp_path / "laws").exists()
