"""A07 행정동 지표의 분기 선택과 값 계산(DB 없음). 실제 쿼리는 test_service_db.py."""

import pytest

from app.explore import service
from app.explore.schemas import DongStats
from app.explore.service import PopulationRow, Quarters, StoreStatRow

LATEST = {"region_store_stats": "20254", "region_sales": "20254", "region_population": "20262"}

# 분기 선택


@pytest.mark.parametrize(
    ("latest", "expected"),
    [
        # 세 자료가 모두 성공한 가장 최근 분기
        (LATEST, Quarters("20254", "20254", False)),
        (LATEST | {"region_population": "20253"}, Quarters("20253", "20253", False)),
        (LATEST | {"region_sales": "20251"}, Quarters("20251", "20251", False)),
        # 하나라도 성공한 적이 없으면 고를 수 없다
        ({k: v for k, v in LATEST.items() if k != "region_population"}, None),
        ({k: v for k, v in LATEST.items() if k != "region_sales"}, None),
        ({}, None),
    ],
)
def test_quarter_is_latest_common_quarter(latest, expected):
    assert service.choose_quarters(latest, population_suspended=False) == expected


@pytest.mark.parametrize(
    ("population", "expected"),
    [
        ("20251", Quarters("20254", "20251", True)),
        (None, Quarters("20254", None, True)),
    ],
)
def test_suspended_population_is_reference_only(population, expected):
    latest = {"region_store_stats": "20254", "region_sales": "20261"}
    if population:
        latest["region_population"] = population

    assert service.choose_quarters(latest, population_suspended=True) == expected


# 값 계산


def stat(similar=10, franchise=2, opened=1, closed=2, open_rate=0.1, close_rate=0.2):
    return StoreStatRow(similar, franchise, opened, closed, open_rate, close_rate)


TIME = {"00_06": 300, "06_11": 600, "11_14": 900, "14_17": 600, "17_21": 450, "21_24": 150}
AGE = {"10": 300, "20": 600, "30": 900, "40": 600, "50": 300, "60_plus": 300}


def population(total=3000, by_time=TIME, by_age=AGE):
    return PopulationRow(total=total, by_time=by_time, by_age=by_age)


def test_single_source_uses_source_rates_and_daily_population():
    values = service.combine_dong_values([stat()], [30_000_000], [population()], same_quarter=True)

    assert values == {
        # 원천 3,000은 일평균의 3배
        "floating_population": 1000,
        "population_by_time": {k: v // 3 for k, v in TIME.items()},
        "population_by_age": {k: v // 3 for k, v in AGE.items()},
        # 3,000 ÷ 3 ÷ 유사 업종 점포 10
        "population_per_store": 100,
        # 분기 매출 3,000만 ÷ 점포 10 ÷ 3개월
        "avg_sales_per_store": 1_000_000,
        "sales_unit_verified": True,
        "open_rate": 0.1,
        "close_rate": 0.2,
        "franchise_ratio": 0.2,
    }


def test_merged_sources_add_counts_and_recompute_rates():
    stats = [
        stat(similar=4, franchise=1, opened=1, closed=0, open_rate=0.25, close_rate=0.0),
        stat(similar=6, franchise=2, opened=2, closed=1, open_rate=0.33, close_rate=0.17),
    ]

    values = service.combine_dong_values(
        stats, [1_200_000], [population(300, {}, {})], same_quarter=True
    )

    assert (values["open_rate"], values["close_rate"]) == (0.3, 0.1)
    assert values["franchise_ratio"] == 0.3
    assert values["avg_sales_per_store"] == 40_000
    assert (values["floating_population"], values["population_per_store"]) == (100, 10)


def test_merged_rate_is_null_when_a_source_count_is_missing():
    stats = [stat(opened=None), stat()]

    values = service.combine_dong_values(stats, [], [], same_quarter=True)

    assert values["open_rate"] is None
    assert values["close_rate"] == 0.2


def test_missing_values_stay_null_not_zero():
    values = service.combine_dong_values([], [], [], same_quarter=True)

    assert all(values[name] is None for name in service.NULLABLE_DONG_FIELDS if name in values)


def test_no_store_count_hides_per_store_values():
    values = service.combine_dong_values(
        [stat(similar=0, franchise=0, opened=0, closed=0, open_rate=None, close_rate=None)],
        [5_000_000],
        [population()],
        same_quarter=True,
    )

    assert values["avg_sales_per_store"] is None
    assert values["population_per_store"] is None
    assert values["franchise_ratio"] is None
    assert values["floating_population"] == 1000


def test_per_store_population_is_null_when_quarters_differ():
    values = service.combine_dong_values([stat()], [], [population()], same_quarter=False)

    assert values["population_per_store"] is None
    assert values["floating_population"] == 1000


def test_partial_population_breakdown_is_null():
    values = service.combine_dong_values(
        [], [], [population(by_time=TIME | {"11_14": None})], same_quarter=True
    )

    assert values["population_by_time"] is None
    assert values["population_by_age"] is not None


@pytest.mark.parametrize(("raw", "daily"), [(0, 0), (1, 0), (2, 1), (3_522_244, 1_174_081)])
def test_daily_average_rounds_half_away(raw, daily):
    # 3,522,244 ÷ 3 = 1,174,081.33 (청운효자동 2026년 2분기, 화면 117만)
    assert service.daily_average(raw) == daily


def test_missing_lists_null_fields():
    stats = DongStats(
        source_regions=[{"code": "11110515", "name": "청운효자동"}],
        relation="same",
        quarter="20254",
        population_quarter="20254",
        population_reference_only=False,
        **service.combine_dong_values([stat()], [], [], same_quarter=True),
    )

    assert service.missing_dong_fields(stats) == [
        "floating_population",
        "population_by_time",
        "population_by_age",
        "population_per_store",
        "avg_sales_per_store",
    ]
