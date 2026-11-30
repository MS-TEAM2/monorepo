"""데이터 확인 1–3 판정(기획서 18번). 데이터는 모두 가짜 값이다."""

from datetime import date

import pandas as pd
import pytest

from ai_core.ingest import data_check as dc
from ai_core.ingest.licenses import SOURCES, clean

AS_OF = date(2026, 11, 30)


def store(no: str, **kw) -> dict:
    row = {
        "management_no": no,
        "name": "가상식당",
        "source_type": "한식",
        "status_code": "01",
        "licensed_on": "2024-03-02",
        "closed_on": "",
        "area_sqm": "33.5",
        "road_address": "서울특별시 가상구 가상로 1",
        "lot_address": "서울특별시 가상구 가상동 1",
        "x": "200000.1",
        "y": "450000.2",
        "source_updated_at": "2026-11-20 10:00:00",
    }
    return row | kw


def cleaned(rows: list[dict], source: str = "general"):
    return clean(SOURCES[source], pd.DataFrame(rows, dtype=str))


# ---------- 1번 최신성 ----------
def fresh_rows(updated: str) -> list[dict]:
    return [
        store("1", licensed_on="2026-09-01", source_updated_at=updated),
        store(
            "2",
            status_code="03",
            licensed_on="2024-01-01",
            closed_on="2026-10-15",
            source_updated_at=updated,
        ),
    ]


@pytest.mark.parametrize(
    ("updated", "days", "passed"),
    [("2026-11-16 09:00:00", 14, True), ("2026-11-15 09:00:00", 15, False)],
)
def test_freshness_counts_14_days_from_the_check_date(updated, days, passed):
    report = dc.freshness(cleaned(fresh_rows(updated)), AS_OF)
    assert report["days_since_update"] == days
    assert report["updated_within_days"] is passed
    assert report["passed"] is passed


def test_freshness_needs_both_licenses_and_closures_in_aug_to_nov():
    rows = [
        store("1", licensed_on="2026-09-01", source_updated_at="2026-11-29 09:00:00"),
        store("2", status_code="03", licensed_on="2024-01-01", closed_on="2026-07-31"),
    ]
    report = dc.freshness(cleaned(rows), AS_OF)
    assert report["licensed_8_11"] == 1
    assert report["closed_8_11"] == 0  # 7월 폐업은 세지 않는다
    assert report["updated_within_days"] is True
    assert report["passed"] is False


def test_freshness_uses_the_check_year_only():
    rows = [store("1", licensed_on="2025-09-01", closed_on="2025-10-01", status_code="03")]
    report = dc.freshness(cleaned(rows), AS_OF)
    assert report["licensed_8_11"] == 0
    assert report["closed_8_11"] == 0


# ---------- 2번 업종 매핑 ----------
def test_mapping_is_judged_on_2023_2025_and_open_now_only():
    rows = [store(str(i)) for i in range(9)]  # 2024년 개업, 영업 중, 한식
    rows.append(store("9", source_type="기타"))  # 미분류는 분모에 남는다
    rows.append(store("10", source_type="기타", licensed_on="2021-05-01", status_code="03"))
    report = dc.mapping_check(cleaned(rows).stores)
    rates = report["rates"]
    assert rates["licensed_2023_2025"]["rate"] == 90.0
    assert rates["open_now"]["rate"] == 90.0
    assert rates["licensed_2021_plus"]["rate"] < 90  # 참고값이라 판정에 쓰지 않는다
    assert rates["licensed_2021_plus"]["judged"] is False
    assert report["passed"] is True


def test_confirmed_popups_leave_the_denominator_with_their_reason():
    rows = [store(str(i)) for i in range(8)]
    rows.append(store("8", source_type="기타"))  # 미분류, 팝업 아님
    rows.append(store("9", source_type="기타", name="가상 한시적 매장"))  # 미분류, 확정 팝업
    stores = cleaned(rows).stores
    from ai_core.survival.labels import popup_reasons

    popup = popup_reasons(stores)
    assert popup.notna().sum() == 1
    report = dc.mapping_check(stores, popup)
    assert report["rates_before_popup"]["licensed_2023_2025"] == 80.0
    assert report["rates"]["licensed_2023_2025"]["rate"] == 88.9  # 8 / 9
    assert report["rates"]["licensed_2023_2025"]["excluded"] == 1
    assert report["excluded_by"] == {"popup_hanshi": 1}


def test_popup_on_an_excluded_store_is_not_counted_twice():
    rows = [store("1"), store("2", name="가상 편의점 한시적", source_type="편의점")]
    stores = cleaned(rows).stores
    report = dc.mapping_check(stores, pd.Series(["hanshi", "hanshi"], index=stores.index))
    assert "popup_hanshi" in report["excluded_by"]
    assert report["excluded_by"]["popup_hanshi"] == 1  # 이미 비대상이 아닌 매장만 팝업 사유


@pytest.mark.parametrize(
    ("rate", "band"),
    [
        (90.0, dc.PASS),
        (89.9, "80_90_show_missing_rate"),
        (80.0, "80_90_show_missing_rate"),
        (79.9, "below_80_reduce_scope"),
        (None, None),
    ],
)
def test_mapping_band_follows_alternative_e(rate, band):
    assert dc._band(rate) == band


# ---------- 3번 유동인구 ----------
def population(values: dict[str, dict[str, int]]) -> pd.DataFrame:
    return pd.DataFrame(
        [
            {"quarter": q, "source_code": code, "total": v}
            for code, by_quarter in values.items()
            for q, v in by_quarter.items()
        ]
    )


def test_population_reports_changes_and_leaves_explanation_to_people():
    rows = population(
        {
            "11110515": {"20261": 100, "20262": 102},
            "11110530": {"20261": 100, "20262": 150},  # 50% 급변
        }
    )
    report = dc.population_check(rows, {"11110530": "가상2동"})
    assert report["has_target_quarter"] is True
    assert report["dongs_in_target_quarter"] == 2
    assert report["seoul_change_pct"] == {"20262": 26.0}
    assert report["dong_swing_count"] == 1
    assert report["dong_swings_top"][0] == {
        "source_code": "11110530",
        "name": "가상2동",
        "quarter": "20262",
        "change_pct": 50.0,
    }
    assert report["status"] == dc.NEEDS_REVIEW


def test_population_fails_without_the_target_quarter():
    report = dc.population_check(population({"11110515": {"20254": 100, "20261": 101}}))
    assert report["has_target_quarter"] is False
    assert report["status"] == dc.FAIL


def test_population_fails_when_a_dong_disappears_in_the_target_quarter():
    rows = population({"11110515": {"20261": 100, "20262": 100}, "11110530": {"20261": 100}})
    report = dc.population_check(rows)
    assert report["dongs_missing_from_previous"] == ["11110530"]
    assert report["status"] == dc.FAIL


# ---------- 판정표 ----------
def decisions(fresh: bool, mapping: bool, pop: str) -> list[str]:
    return [r["decision"] for r in dc.decide(dc.outcomes(fresh, mapping, pop))]


@pytest.mark.parametrize(
    ("fresh", "mapping", "pop", "expected"),
    [
        (True, True, dc.PASS, ["계획대로"]),
        (True, True, dc.FAIL, ["상권 요약의 유동인구만 조정하고 계획대로"]),
        (True, False, dc.PASS, ["업종 통합·제외 후 진행"]),
        (True, False, dc.FAIL, ["업종 통합·제외 후 진행"]),
    ],
)
def test_decision_table_rows_when_freshness_passes(fresh, mapping, pop, expected):
    assert decisions(fresh, mapping, pop) == expected


def test_failed_freshness_leaves_alternative_and_all_failed_to_the_team():
    assert decisions(False, True, dc.PASS) == [
        "기준일 표시와 기능 축소 후 진행",
        "서비스 범위를 다시 승인",
    ]
    assert decisions(False, False, dc.FAIL) == [
        "기능 축소와 업종 통합·제외 후 팀 재확인",
        "서비스 범위를 다시 승인",
    ]


def test_population_review_matters_only_when_the_others_pass():
    assert decisions(True, True, dc.NEEDS_REVIEW) == [
        "계획대로",
        "상권 요약의 유동인구만 조정하고 계획대로",
    ]
    assert decisions(True, False, dc.NEEDS_REVIEW) == ["업종 통합·제외 후 진행"]


def test_build_report_decides_only_when_one_row_is_left():
    general = cleaned(
        [store("1", licensed_on="2026-09-01", source_updated_at="2026-11-29 09:00:00")]
        + [store("2", status_code="03", closed_on="2026-10-01")]
    )
    rest = cleaned([store("1", source_type="커피숍")], "rest")
    rows = population({"11110515": {"20261": 100, "20262": 101}})
    report = dc.build_report({"general": general, "rest": rest}, rows, AS_OF)
    assert report["check_1_freshness"]["sources"]["general"]["passed"] is True
    assert report["check_2_mapping"]["passed"] is True
    assert report["decided"] is None  # 3번 급변 설명이 사람 확인 전
    assert len(report["decision_candidates"]) == 2


def test_main_does_not_overwrite_an_existing_report(tmp_path):
    out = tmp_path / "report.json"
    out.write_text("{}", encoding="utf-8")
    with pytest.raises(SystemExit):
        dc.main(["--csv-dir", str(tmp_path), "--stats-dir", str(tmp_path), "--out", str(out)])
    assert out.read_text(encoding="utf-8") == "{}"
