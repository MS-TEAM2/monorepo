"""색인 범위 목록(law_scope.csv)의 형식과 제외 원칙."""

import csv

from ai_core.contract import law_collect as lc


def load():
    with (lc.HERE / "law_scope.csv").open(encoding="utf-8") as f:
        return list(csv.DictReader(f))


def test_rows_are_unique_per_topic_and_tier_is_known():
    rows = load()

    keys = [(r["topic_id"], r["law_name"], r["article"]) for r in rows]
    assert len(keys) == len(set(keys))
    assert {r["tier"] for r in rows} == {"1", "2", "3"}


def test_excluded_articles_are_not_in_scope():
    scoped = {(r["law_name"], r["article"]) for r in load()}

    excluded = {
        ("민법", "640조"),  # 2기 연체. 상가는 3기 규정과 혼동된다
        ("상가건물 임대차보호법", "10조의9"),
        ("공인중개사법", "25조의3"),  # 주택 임대차
        ("소송촉진 등에 관한 특례법", "3조"),
    }
    assert not scoped & excluded
    assert not {law for law, _ in scoped} & {"이자제한법", "주택임대차보호법"}


def test_every_indexed_article_is_an_api_target():
    """색인 조문이 API 수집 대상에서 빠지면 API 본문과 비교할 수 없다."""
    targets = {t.law_name: t for t in lc.load_targets()}
    with (lc.HERE / "law_scope.csv").open(encoding="utf-8") as f:
        rows = [r for r in csv.DictReader(f) if r["tier"] in ("1", "2")]

    for row in rows:
        number, _, branch = row["article"].partition("조")
        assert targets[row["law_name"]].wants(int(number), int(branch.removeprefix("의") or 0)), (
            f"{row['law_name']} {row['article']}"
        )
