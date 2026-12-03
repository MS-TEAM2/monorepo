"""1·2·3년 연차별 로지스틱 (SCRUM-279)."""

import json
from dataclasses import replace
from datetime import date

import pandas as pd
import pytest

from ai_core.predict import predict_survival
from ai_core.survival import hazard, registry
from ai_core.survival.baseline import fit_baseline
from ai_core.survival.contract import LocationHistory, SurvivalQuery, WindowHistory
from ai_core.survival.features import (
    LEGACY_HISTORY,
    HistorySpec,
    candidate_radius,
    history_spec,
    location_history,
)

LAT, LON = 37.5665, 126.978
AS_OF = date(2025, 6, 1)
SPEC = HistorySpec(radius_m=10.0, window_months=12)


def store(name, licensed, closed=None, d_lat=0.0, uptae="한식"):
    """`CANDIDATE_COLUMNS` 모양의 매장. 위도 1e-5도는 약 1.1m다."""
    return {
        "source": "general",
        "name": name,
        "source_type": uptae,
        "category_id": "korean",
        "licensed_on": licensed,
        "closed_on": closed,
        "road_address": "서울 중구 세종대로 110",
        "lot_address": None,
        "lat": LAT + d_lat,
        "lon": LON,
    }


CANDIDATES = [
    store("in-window", "2025-01-10"),
    store("in-window-closed", "2024-08-01", closed="2025-03-01"),
    store("closes-on-as-of", "2024-09-01", closed="2025-06-01"),  # 기준일 폐업은 폐업 아님
    store("before-window", "2024-05-31"),
    store("on-as-of", "2025-06-01"),  # 기준일 당일 인허가는 세지 않는다
    store("8m-away", "2025-02-01", d_lat=7e-5),
    store("15m-away", "2025-02-01", d_lat=14e-5),
    store("excluded", "2025-02-01", uptae="단란주점"),
]


def test_window_history_counts_only_window_before_as_of_within_radius():
    got = location_history(CANDIDATES, LAT, LON, AS_OF, SPEC)
    # in-window, in-window-closed, closes-on-as-of, 8m-away
    assert got == WindowHistory(spot_open_window=4, spot_close_window=1)
    two = location_history(CANDIDATES, LAT, LON, AS_OF, HistorySpec(2.0, 12))
    assert two == WindowHistory(spot_open_window=3, spot_close_window=1)


def test_window_history_ignores_stores_licensed_before_2022():
    old = [store("2021", "2021-12-31"), store("2022", "2022-01-01")]
    got = location_history(old, LAT, LON, date(2022, 6, 1), HistorySpec(10.0, 12))
    assert got == WindowHistory(spot_open_window=1, spot_close_window=0)


def test_legacy_spec_keeps_old_history():
    got = location_history(CANDIDATES, LAT, LON, AS_OF)
    assert isinstance(got, LocationHistory)
    assert history_spec(object()) == LEGACY_HISTORY


def test_candidate_radius_is_wider_than_match_radius():
    assert candidate_radius(LEGACY_HISTORY) == 10.0
    assert candidate_radius(SPEC) == 15.0


def _labels_from(stores_rows, target):
    """`location_history`의 매장과 같은 매장을 라벨 모양으로 바꾼다."""
    rows = []
    for i, s in enumerate([*stores_rows, target]):
        rows.append(
            {
                "source": "general",
                "management_no": f"M{i}",
                "category_id": "korean",
                "licensed_on": s["licensed_on"],
                "closed_on": s["closed_on"],
                "obs_end": "2026-11-06",
                "cohort_year": int(s["licensed_on"][:4]),
                "duration_days": 100,
                "event": False,
                "dong_code": "11140550",
                "lat": s["lat"],
                "lon": s["lon"],
                "area_sqm": 30.0,
                "popup_confirmed": False,
                "m12_exclude_reason": "not_target" if s["source_type"] == "단란주점" else None,
            }
        )
    return pd.DataFrame(rows)


def test_training_history_matches_inference_history():
    """학습(`add_history`)과 서버(`location_history`)가 같은 값을 센다."""
    target = store("target", AS_OF.isoformat())
    pool, rows = hazard.prepare(_labels_from(CANDIDATES, target))
    rows = hazard.add_history(pool, rows, SPEC)
    trained = rows[rows["management_no"] == f"M{len(CANDIDATES)}"].iloc[0]
    served = location_history(CANDIDATES, LAT, LON, AS_OF, SPEC)
    assert (trained["spot_open_window"], trained["spot_close_window"]) == (
        served.spot_open_window,
        served.spot_close_window,
    )


def test_person_years_use_only_fully_observed_years():
    rows = pd.DataFrame(
        {
            "licensed_on": pd.to_datetime(["2023-01-01", "2026-03-01", "2024-06-01"]),
            "obs_end": pd.Timestamp("2026-11-06"),
            # 1년차 폐업 / 관측 8개월 중 폐업(그 해를 다 못 봐 빼야 함) / 2년차 폐업
            "duration_days": [200, 100, 500],
            "event": [True, True, True],
        }
    )
    py = hazard.person_years(rows)
    assert sorted(zip(py["k"], py["survived"], strict=True)) == [
        (1, 0),
        (1, 1),
        (2, 0),
    ]


@pytest.fixture(scope="module")
def sample_model():
    labels = hazard.sample_labels()
    return labels, hazard.fit_model(labels, fit_baseline(labels), version="t", rounds=5)


def query(**changes):
    base = SurvivalQuery(
        category_id="cafe",
        lat=LAT,
        lng=LON,
        as_of=date(2026, 12, 1),
        area_sqm=33.0,
        location_history=WindowHistory(3, 1),
        dong_code="11110515",
    )
    return replace(base, **changes)


def test_model_predicts_three_logistic_points_in_order(sample_model):
    _, model = sample_model
    result = predict_survival(model, query())
    assert [(p.method, p.scope) for p in result.points] == [("logistic", "location_category")] * 3
    values = [p.probability for p in result.points]
    assert values[0] >= values[1] >= values[2]
    assert all(p.lower <= p.probability <= p.upper for p in result.points)
    assert {f.name for f in result.factors} <= set(hazard.FACTOR_GROUPS)
    assert model.history_spec == hazard.HISTORY == HistorySpec(10.0, 12)
    assert history_spec(model) == HistorySpec(10.0, 12)


@pytest.mark.parametrize(
    "changes",
    [
        {"area_sqm": None},
        {"location_history": None},
        {"location_history": LocationHistory(1, 1, 0)},
        {"dong_code": None},
        {"dong_code": "41135550"},  # 서울 밖 구 코드
    ],
)
def test_model_falls_back_to_baseline_without_inputs(sample_model, changes):
    _, model = sample_model
    result = predict_survival(model, query(**changes))
    assert [p.method for p in result.points] == ["km_baseline"] * 3
    assert result.model_version == "t" and result.factors == ()


def test_more_history_changes_probability(sample_model):
    """위치 입력이 확률에 들어간다(같은 업종·면적이어도 위치마다 다르다)."""
    _, model = sample_model
    a = predict_survival(model, query(location_history=WindowHistory(0, 0))).points[2]
    b = predict_survival(model, query(location_history=WindowHistory(30, 20))).points[2]
    assert a.probability != b.probability


def test_gu_changes_probability_for_all_years(sample_model):
    """같은 업종·면적·자리 이력이어도 자치구가 다르면 1·2·3년 확률이 다르다."""
    _, model = sample_model
    assert model.region and set(hazard.GU_COLUMNS) <= set(model.columns)
    a = predict_survival(model, query(dong_code="11110515")).points
    b = predict_survival(model, query(dong_code="11680640")).points
    assert all(x.probability != y.probability for x, y in zip(a, b, strict=True))


def test_final_requires_dev_report_and_runs_once(tmp_path, monkeypatch):
    labels = hazard.sample_labels()
    path = tmp_path / "labels.csv"
    labels.to_csv(path, index=False)
    with pytest.raises(SystemExit):
        hazard.evaluate_command(path, tmp_path / "out", final=True)
    dev = hazard.evaluate_command(path, tmp_path / "out", final=False)
    assert set(dev["stages"]) == {"dong_cv", "cohort_order"}
    assert "36" in dev["stages"]["dong_cv"] and "36" not in dev["stages"]["cohort_order"]
    monkeypatch.setattr(hazard, "run_final", lambda _: pytest.fail("통과 못 한 후보는 시험 안 함"))
    report = json.loads((tmp_path / "out" / hazard.DEV_REPORT).read_text(encoding="utf-8"))
    report["selected_passes_dev"] = False
    (tmp_path / "out" / hazard.DEV_REPORT).write_text(json.dumps(report), encoding="utf-8")
    with pytest.raises(SystemExit):
        hazard.evaluate_command(path, tmp_path / "out", final=True)


def _evaluation(model_report: dict) -> dict:
    return {
        "config": json.loads(json.dumps(hazard.config())),
        "data_sha256": model_report["data_sha256"],
        "selected": hazard.SELECTED,
        "service_method": "logistic",
        "final_passes": True,
        "replace_baseline": True,
        "stage": {
            "12": {
                "n": 100,
                "models": {
                    hazard.SELECTED: {
                        "brier": 0.1,
                        "auc": 0.7,
                        "calibration": {"mean_gap": 0.0, "ece": 0.01},
                    }
                },
            }
        },
    }


def test_registry_accepts_hazard_model_only_with_matching_reports(tmp_path, sample_model):
    import joblib

    labels, model = sample_model
    report = json.loads(json.dumps(hazard.model_report(model, labels)))
    report["data_sha256"] = "abc"
    model_path, report_path, eval_path = (
        tmp_path / "m.joblib",
        tmp_path / "r.json",
        tmp_path / "e.json",
    )
    joblib.dump(model, model_path)
    report_path.write_text(json.dumps(report), encoding="utf-8")
    evaluation = _evaluation(report)
    eval_path.write_text(json.dumps(evaluation), encoding="utf-8")

    entry = registry.build_entry(model_path, report_path, eval_path)
    assert entry.name == "t" and entry.metrics["12개월 AUC (2025 시험)"] == 0.7

    for change in (
        {"data_sha256": "other"},
        {"final_passes": False},
        {"config": {**evaluation["config"], "selected": "yearwise_2m_12"}},
    ):
        eval_path.write_text(json.dumps({**evaluation, **change}), encoding="utf-8")
        with pytest.raises(registry.RegistryError):
            registry.build_entry(model_path, report_path, eval_path)

    eval_path.write_text(json.dumps(evaluation), encoding="utf-8")
    bad = json.loads(json.dumps(report))
    bad["coefficients"][1]["intercept"] += 0.1
    report_path.write_text(json.dumps(bad), encoding="utf-8")
    with pytest.raises(registry.RegistryError):
        registry.build_entry(model_path, report_path, eval_path)


def test_sample_data_runs_end_to_end():
    assert hazard.main([]) == 0
