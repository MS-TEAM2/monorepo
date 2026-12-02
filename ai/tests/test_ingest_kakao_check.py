"""카카오 좌표 확인(SCRUM-254). 데이터와 카카오 응답은 모두 가짜 값이고 네트워크를 쓰지 않는다."""

import http.client
import io
import json
import urllib.error
from datetime import date

import pandas as pd
import pytest

from ai_core.ingest.categories import MAPPED
from ai_core.ingest.kakao_check import (
    build_sample,
    check_model,
    compare,
    kakao_geocode,
    main,
    search_address,
)
from ai_core.survival.features import SPOT_COLUMNS, location_history

LAT, LON = 37.5, 127.0
M_PER_DEG_LAT = 111_000
AS_OF = date(2026, 11, 24)


def north(m: float) -> float:
    return LAT + m / M_PER_DEG_LAT


def store(no: str, lat: float = LAT, licensed: str = "2023-03-01", **kw) -> dict:
    row = {
        "source": "general",
        "management_no": no,
        "name": f"가상식당{no}",
        "source_type": "한식",
        "category_id": "korean",
        "mapping_status": MAPPED,
        "licensed_on": date.fromisoformat(licensed),
        "closed_on": None,
        "area_sqm": 30.0,
        "road_address": f"서울특별시 가상구 가상로 {no}, 1층 (가상동)",
        "lot_address": None,
        "lat": lat,
        "lon": LON,
    }
    return row | kw


def labels_of(stores: pd.DataFrame, **kw) -> pd.DataFrame:
    keys = ["source", "management_no", "category_id", "area_sqm", "lat", "lon"]
    return stores[keys].assign(**{"m12_sample": True, "cohort_year": 2023} | kw)


@pytest.mark.parametrize(
    ("road", "lot", "expected"),
    [
        ("서울특별시 가상구 가상로 12, 2층 (가상동)", None, "서울특별시 가상구 가상로 12"),
        ("서울특별시 가상구 가상로4길 5-1 1층", None, "서울특별시 가상구 가상로4길 5-1"),
        ("서울특별시 가상구 가상로 4길 5", None, "서울특별시 가상구 가상로 4길 5"),
        ("서울특별시 가상구 가상로 지하 7 (가상동)", None, "서울특별시 가상구 가상로 지하 7"),
        (None, "서울특별시 가상구 가상동 12-3 가상빌딩 1층", "서울특별시 가상구 가상동 12-3"),
        (None, "서울특별시 가상구 가상동1가 8번지 2호", "서울특별시 가상구 가상동1가 8"),
        (None, "서울특별시 가상구 가상동", None),
        (None, None, None),
    ],
)
def test_search_address_keeps_building_number_only(road, lot, expected):
    got = search_address(pd.Series([road], dtype=object), pd.Series([lot], dtype=object)).iloc[0]
    assert (None if pd.isna(got) else got) == expected


def test_sample_takes_each_address_once_from_target_years():
    stores = pd.DataFrame(
        [
            store("1"),
            store("2", road_address="서울특별시 가상구 가상로 1 2층"),  # 1과 같은 건물
            store("3"),
            store("4"),  # 12개월 표본 아님
            store("5"),  # 대상 연도 아님
            store("6", road_address=None),  # 검색어를 만들 수 없음
        ]
    )
    labels = labels_of(stores)
    labels.loc[labels["management_no"] == "4", "m12_sample"] = False
    labels.loc[labels["management_no"] == "5", "cohort_year"] = 2022
    sample, counts = build_sample(stores, labels, size=10)
    assert sorted(sample["query"]) == ["서울특별시 가상구 가상로 1", "서울특별시 가상구 가상로 3"]
    assert counts == {
        "target_stores": 4,
        "no_search_address": 1,
        "unique_addresses": 2,
        "sample_size": 2,
    }
    again, _ = build_sample(stores, labels, size=10)
    pd.testing.assert_frame_equal(sample, again)


def test_compare_reports_distance_and_history_change():
    stores = pd.DataFrame(
        [
            store("1", lat=north(0)),
            store("2", lat=north(100)),
            store("3", lat=north(200)),
            store("4", lat=north(0), licensed="2021-01-01"),  # 1과 같은 자리의 과거 개업
        ]
    )
    sample, _ = build_sample(stores, labels_of(stores[stores["management_no"] != "4"]))
    answers = {
        "서울특별시 가상구 가상로 1": (north(1), LON),  # 1m: 이력 그대로
        "서울특별시 가상구 가상로 2": (north(150), LON),  # 50m: 이력이 0건이 됨
        "서울특별시 가상구 가상로 3": None,
    }
    report = compare(stores, sample, answers.__getitem__, AS_OF)
    assert (report["found"], report["not_found"]) == (2, 1)
    assert report["distance"]["within_2m_pct"] == 50.0
    assert report["distance"]["max_m"] == pytest.approx(50, abs=0.5)
    assert report["history"]["all_three_equal_pct"] == 50.0
    assert report["history"]["license_has_history"] == 2
    assert report["history"]["lost_to_zero"] == 1
    assert report["history"]["lost_to_zero_pct"] == 50.0
    assert "probability_12m" not in report


def test_compare_counts_history_like_serving():
    """같은 좌표의 이력은 추론이 쓰는 `location_history`와 같아야 한다."""
    stores = pd.DataFrame(
        [
            store("1"),
            store("2", licensed="2026-06-01"),
            store("3", licensed="2022-01-01", closed_on=date(2022, 5, 1)),
        ]
    )
    sample, _ = build_sample(stores, labels_of(stores.iloc[:1]))
    expected = location_history(stores.to_dict("records"), LAT, LON, AS_OF)
    seen = []

    class FakeModel:
        def predict_survival(self, query):
            seen.append(query.location_history)
            point = type("P", (), {"method": "logistic", "probability": 0.8})
            return type("R", (), {"points": (point,)})

    report = compare(stores, sample, lambda _: (LAT, LON), AS_OF, FakeModel())
    assert seen == [expected, expected]
    assert [getattr(expected, c) for c in SPOT_COLUMNS] == [3, 1, 1]
    assert report["probability_12m"] == {
        "n": 1,
        "median_pp": 0.0,
        "p90_pp": 0.0,
        "max_pp": 0.0,
        "within_1pp_pct": 100.0,
    }


def test_report_has_no_address_or_coordinate():
    stores = pd.DataFrame([store("1")])
    sample, counts = build_sample(stores, labels_of(stores))
    report = compare(stores, sample, lambda _: (37.512345, 127.012345), AS_OF)
    text = json.dumps(report | counts, ensure_ascii=False)
    for secret in ("가상", "37.5", "127.0"):
        assert secret not in text


def test_kakao_geocode_reads_first_document():
    calls = []

    def opener(request, timeout):
        calls.append(request)
        return io.BytesIO(json.dumps({"documents": [{"x": "127.1", "y": "37.6"}]}).encode())

    assert kakao_geocode("fake-key", opener)("가상로 1") == (37.6, 127.1)
    assert calls[0].get_header("Authorization") == "KakaoAK fake-key"
    assert calls[0].full_url.startswith("https://dapi.kakao.com/v2/local/search/address.json?")


def test_kakao_geocode_without_result():
    def opener(request, timeout):
        return io.BytesIO(b'{"documents": []}')

    assert kakao_geocode("fake-key", opener)("가상로 1") is None


def test_kakao_error_hides_address_and_key():
    def opener(request, timeout):
        raise urllib.error.HTTPError(request.full_url, 401, "Unauthorized", {}, None)

    with pytest.raises(RuntimeError) as raised:
        kakao_geocode("fake-key", opener)("secret-address")
    assert str(raised.value) == "카카오 호출 실패 (HTTP 401)"
    assert raised.value.__suppress_context__


@pytest.mark.parametrize(
    "body", [b'{"documents": [{}]}', b'{"documents": [{"x": "a", "y": "b"}]}', b"[]", b"{}", b"x"]
)
def test_kakao_unexpected_response_is_one_error(body):
    with pytest.raises(RuntimeError, match="^카카오 호출 실패"):
        kakao_geocode("fake-key", lambda request, timeout: io.BytesIO(body))("가상로 1")


def test_kakao_broken_connection_hides_address():
    def opener(request, timeout):
        raise http.client.InvalidURL("secret-address")

    with pytest.raises(RuntimeError) as raised:
        kakao_geocode("fake-key", opener)("secret-address")
    assert str(raised.value) == "카카오 호출 실패 (InvalidURL)"


@pytest.mark.parametrize("points", [(), (type("P", (), {"method": "km_baseline"}),)])
def test_check_model_rejects_model_without_logistic(points):
    """기준선 파일이나 기준일이 맞지 않는 모델은 호출 전에 걸러야 한다."""

    class NoLogistic:
        def predict_survival(self, query):
            return type("R", (), {"points": points})

    with pytest.raises(ValueError, match="로지스틱"):
        check_model(NoLogistic(), AS_OF)


def test_main_requires_key_unless_dry_run(monkeypatch, tmp_path, capsys):
    monkeypatch.delenv("KAKAO_REST_API_KEY", raising=False)
    with pytest.raises(SystemExit):
        main(["--csv-dir", str(tmp_path)])
    assert "KAKAO_REST_API_KEY" in capsys.readouterr().err
