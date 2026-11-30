"""생존 피처(SCRUM-118). 데이터는 모두 가짜 값이다."""

import pandas as pd
import pytest

from ai_core.ingest.categories import EXCLUDED, MAPPED, UNMAPPED
from ai_core.survival.features import (
    ADDR_SPOT_COLUMNS,
    FEATURE_COLUMNS,
    RADIUS_COLUMNS,
    SPOT_COLUMNS,
    build_features,
    feature_report,
)
from ai_core.survival.labels import build_labels

LAT, LON = 37.5, 127.0
M_PER_DEG_LAT = 111_000  # 북쪽으로 움직일 때 위도 1도 ≈ 111km

UPDATED = "2026-11-06 01:00:00+00:00"


def store(no: str, licensed: str | None, closed: str | None = None, **kw) -> dict:
    row = {
        "source": "general",
        "management_no": no,
        "name": f"가상식당{no}",
        "category_id": "korean",
        "mapping_status": MAPPED,
        "status": "closed" if closed else "open",
        "licensed_on": licensed,
        "closed_on": closed,
        "area_sqm": 30.0,
        "road_address": f"서울특별시 가상구 가상로 {no}",
        "lot_address": None,
        "source_updated_at": UPDATED,
        "lat": LAT,
        "lon": LON,
        "dong_code": "11000000",
    }
    return row | kw


def north(m: float) -> float:
    return LAT + m / M_PER_DEG_LAT


def frame(*rows: dict) -> pd.DataFrame:
    f = pd.DataFrame(rows)
    for c in ("licensed_on", "closed_on"):
        f[c] = pd.to_datetime(f[c]).dt.date
    return f


def features(*rows: dict, target: str = "T") -> pd.Series:
    stores = frame(*rows)
    targets = stores.loc[stores["management_no"] == target, ["source", "management_no"]]
    return build_features(stores, targets).set_index("management_no").loc[target]


TARGET = store("T", "2024-03-01")


def test_spot_history_counts_only_before_as_of():
    out = features(
        TARGET,
        store("a", "2020-01-01", "2020-06-01"),  # 같은 자리, 12개월 안 폐업
        store("b", "2023-06-01", "2023-12-01"),  # 같은 자리, 최근 1년 개업, 12개월 안 폐업
        store("c", "2022-01-01", "2023-08-01"),  # 같은 자리, 12개월 넘기고 폐업
        store("d", "2023-12-01", "2024-03-10"),  # 12개월 안 폐업이지만 폐업일이 기준일 뒤
        store("e", "2023-01-01", lat=north(5)),  # 5m 떨어짐: 자리 아님
    )
    assert out["spot_open_total"] == 4
    assert out["spot_open_1y"] == 2  # b, d
    assert out["spot_early_close"] == 2  # a, b (d는 기준일 뒤 폐업이라 모른다)


def test_no_data_on_or_after_as_of_leaks():
    """완료 조건: 개업일 당일과 이후 자료는 피처에 들어가지 않는다."""
    base = [
        TARGET,
        store("p1", "2023-05-01"),
        store("p2", "2023-07-01", "2023-11-01", lat=north(50)),
        store("p3", "2021-01-01", "2023-04-01", lat=north(250)),
    ]
    before = features(*base)
    future = [
        store("f1", "2024-03-01"),  # 당일 인허가, 같은 자리
        store("f2", "2024-03-01", "2024-03-05", lat=north(50)),  # 당일 인허가, 곧 폐업
        store("f3", "2024-06-01", "2024-07-01"),  # 기준일 뒤 개업·폐업
        store("f4", "2025-01-01", lat=north(400)),
    ]
    after = features(*base, *future)
    pd.testing.assert_series_equal(before, after)

    # 기준일 전 개업 매장의 폐업이 당일이나 뒤에 일어나면 '영업 중'으로 센다.
    later_close = [r | {"closed_on": "2024-03-01", "status": "closed"} for r in base[1:2]]
    changed = features(TARGET, *later_close, *base[2:])
    pd.testing.assert_series_equal(before, changed)

    # 현재 영업 상태가 바뀌어도(개업 뒤 정보) 피처는 같다.
    status_only = [r | {"status": "other"} for r in base[1:]]
    pd.testing.assert_series_equal(before, features(TARGET, *status_only))


def test_radius_counts_same_category():
    out = features(
        TARGET,
        store("n1", "2022-01-01", lat=north(50)),  # 영업 중
        store("n2", "2023-06-01", lat=north(90)),  # 영업 중, 최근 1년 개업
        store("n3", "2022-01-01", "2023-10-01", lat=north(80)),  # 최근 1년 폐업
        store("n4", "2021-01-01", "2022-01-01", lat=north(60)),  # 1년보다 전 폐업
        store("w", "2023-06-01", lat=north(150)),  # 150m: 300m 안만
        store("far", "2023-06-01", lat=north(450)),  # 450m: 500m 안만
        store("cafe", "2023-06-01", lat=north(30), category_id="cafe"),  # 다른 업종
    )
    assert (out["same_cat_100m"], out["open_1y_100m"], out["close_1y_100m"]) == (2, 1, 1)
    assert (out["same_cat_300m"], out["open_1y_300m"]) == (3, 2)
    assert (out["same_cat_500m"], out["open_1y_500m"]) == (4, 3)


def test_spot_counts_unmapped_but_not_excluded_or_bad_rows():
    out = features(
        TARGET,
        store("u", "2023-01-01", category_id=None, mapping_status=UNMAPPED),  # 센다
        store("x", "2023-01-01", category_id=None, mapping_status=EXCLUDED),  # 비대상
        store("inv", "2023-05-01", "2023-01-01"),  # 날짜 역전
        store("nolic", None),
        store("noxy", "2023-01-01", lat=None, lon=None),
    )
    assert out["spot_open_total"] == 1
    assert out["same_cat_100m"] == 0  # 미분류는 같은 업종이 아니다


def test_missing_coordinates_or_category_leave_features_empty():
    rows = [
        store("T", "2024-03-01", lat=None, lon=None),
        store("U", "2024-03-01", category_id=None, mapping_status=UNMAPPED),
        store("p", "2023-01-01"),
    ]
    stores = frame(*rows)
    raw = build_features(stores, stores[["source", "management_no"]])
    assert list(raw.columns) == FEATURE_COLUMNS
    out = raw.set_index("management_no")
    assert out.loc["T", SPOT_COLUMNS + RADIUS_COLUMNS].isna().all()
    assert out.loc["U", "spot_open_total"] == 1
    assert out.loc["U", RADIUS_COLUMNS].isna().all()


def test_keys_must_be_unique():
    stores = frame(TARGET)
    targets = pd.concat([stores, stores])[["source", "management_no"]]
    with pytest.raises(ValueError):
        build_features(stores, targets)


def test_report_counts_exclusions_and_missing():
    stores = frame(
        store("1", "2023-01-10"),
        store("2", "2023-02-10", "2023-05-01"),
        store("3", "2023-03-10", lat=None, lon=None),  # 좌표 없음
        store("4", "2023-04-10", area_sqm=0.0),  # 면적 0
    )
    labels = build_labels(stores)
    report = feature_report(labels, build_features(stores, labels))
    assert report["rows"] == 4
    assert report["m12_sample"] == 2
    assert report["m12_exclude_reason"] == {"area_missing_or_zero": 1, "missing_coordinates": 1}
    assert report["missing"]["spot_features"] == 1
    assert report["missing"]["m12_sample_spot_features"] == 0
    assert report["m12_sample_summary"]["spot_open_total"]["nonzero"] == 1  # 2는 1을 본다


ADDR = "서울특별시 가상구 가상로 1, 2층 201호"


def test_address_spot_counts_same_address_only():
    target = store("T", "2024-03-01", road_address=ADDR)
    out = features(
        target,
        store(
            "a", "2020-01-01", "2020-06-01", road_address=ADDR, lat=north(30)
        ),  # 좌표 달라도 센다
        store(
            "b", "2023-06-01", "2023-12-01", road_address="서울특별시  가상구 가상로 1, 2층 201호"
        ),
        store("c", "2023-12-01", "2024-03-10", road_address=ADDR),  # 폐업이 기준일 뒤
        store("d", "2023-01-01", road_address="서울특별시 가상구 가상로 1, 3층 301호"),  # 다른 층
        store("e", "2023-01-01", road_address=None, lot_address=ADDR),  # 도로명 없으면 지번
    )
    assert out["addr_spot_open_total"] == 4  # a, b(공백만 다름), c, e
    assert out["addr_spot_open_1y"] == 2  # b, c
    assert out["addr_spot_early_close"] == 2  # a, b
    # 2m 기준은 좌표가 같은 b, c, d, e를 센다(같은 건물의 다른 층도 섞인다).
    assert out["spot_open_total"] == 4


def test_address_spot_has_no_leak():
    target = store("T", "2024-03-01", road_address=ADDR)
    base = [target, store("p", "2023-05-01", "2023-08-01", road_address=ADDR)]
    before = features(*base)
    after = features(
        *base,
        store("f1", "2024-03-01", "2024-03-02", road_address=ADDR),
        store("f2", "2024-05-01", road_address=ADDR),
    )
    pd.testing.assert_series_equal(before, after)
    assert before["addr_spot_early_close"] == 1


def test_missing_address_leaves_address_features_empty():
    out = features(
        store("T", "2024-03-01", road_address=None, lot_address=None),
        store("p", "2023-01-01"),
    )
    assert out[ADDR_SPOT_COLUMNS].isna().all()
    assert out["spot_open_total"] == 1
