"""Kaplan-Meier 기준선(SCRUM-117). 데이터는 모두 가짜 값이다."""

import json
import subprocess
import sys
from datetime import date

import numpy as np
import pandas as pd
import pytest

from ai_core.predict import load_survival_model, predict_survival
from ai_core.survival.baseline import (
    METRICS_FILENAME,
    MIN_AT_RISK,
    MODEL_FILENAME,
    baseline_report,
    fit_baseline,
    kaplan_meier,
    main,
    sample_labels,
    select_sample,
)
from ai_core.survival.contract import CATEGORY_IDS, REASON_INSUFFICIENT_DATA, SurvivalQuery
from ai_core.survival.labels import kaplan_meier_at


def query(category: str = "korean", as_of: date = date(2026, 11, 30)) -> SurvivalQuery:
    return SurvivalQuery(category_id=category, lat=37.5, lng=127.0, as_of=as_of)


def rows(n: int, duration: int, event: bool, **kw) -> list[dict]:
    row = {
        "source": "general",
        "category_id": "korean",
        "duration_days": duration,
        "event": event,
        "obs_end": "2026-11-06",
        "km_sample": True,
        "popup_confirmed": False,
        "area_sqm": 30.0,
    }
    return [row | kw for _ in range(n)]


def test_hand_calculated_values_and_interval():
    # 10곳: 100일에 2곳 폐업, 200일에 1곳 중도절단, 500일에 1곳 폐업, 나머지 6곳은 1200일 영업 중
    curve = kaplan_meier(
        np.array([100, 100, 200, 500] + [1200] * 6),
        np.array([True, True, False, True] + [False] * 6),
    )
    first, second, third = curve.estimates
    assert first.survival == pytest.approx(0.8)
    assert second.survival == pytest.approx(0.8 * 6 / 7)
    assert third.survival == second.survival
    assert [e.at_risk for e in curve.estimates] == [7, 6, 6]
    # Greenwood 합 2/(10*8) = 0.025, log-log 95%
    se = np.sqrt(0.025) / abs(np.log(0.8))
    assert first.lower == pytest.approx(0.8 ** np.exp(1.959964 * se), rel=1e-6)
    assert first.upper == pytest.approx(0.8 ** np.exp(-1.959964 * se), rel=1e-6)
    assert 0 < first.lower < first.survival < first.upper < 1


def test_event_on_horizon_day_counts():
    curve = kaplan_meier(np.array([365, 366, 2000, 2000]), np.array([True, True, False, False]))
    assert curve.estimates[0].survival == pytest.approx(0.75)


@pytest.mark.parametrize("event", [False, True])
def test_no_interval_when_survival_is_one_or_zero(event):
    curve = kaplan_meier(np.full(5, 100 if event else 1200), np.full(5, event))
    assert curve.estimates[0].survival == (0.0 if event else 1.0)
    assert curve.estimates[0].lower is None and curve.estimates[0].upper is None


def test_point_values_match_label_report_function():
    sample = select_sample(sample_labels())
    for _, g in sample.groupby("category_id"):
        expected = kaplan_meier_at(g["duration_days"], g["event"])
        curve = kaplan_meier(g["duration_days"].to_numpy(), g["event"].to_numpy())
        for estimate, key in zip(curve.estimates, ("12m", "24m", "36m"), strict=True):
            assert round(estimate.survival, 4) == expected[key]["survival"]
            assert estimate.at_risk == expected[key]["at_risk"]


def test_only_confirmed_popups_and_non_samples_are_removed():
    labels = pd.DataFrame(
        rows(3, 1200, False)
        + rows(2, 10, True, popup_confirmed=True)
        + rows(1, 10, True, km_sample=False)
        + rows(1, 10, True, popup_suspect=True, reopen_suspect=True)
    )
    sample = select_sample(labels)
    assert len(sample) == 4
    assert int(sample["event"].sum()) == 1


@pytest.mark.parametrize("area", [None, np.nan, 0, -5])
def test_stores_without_area_are_removed_from_sample(area):
    labels = pd.DataFrame(rows(3, 1200, False) + rows(2, 10, True, area_sqm=area))
    sample = select_sample(labels)
    assert len(sample) == 3
    assert int(sample["event"].sum()) == 0


def test_area_filter_changes_baseline_and_report():
    labels = pd.DataFrame(rows(8, 1200, False) + rows(2, 100, True, area_sqm=None))
    with_area_only = fit_baseline(labels).curves["korean"].estimates[0].survival
    assert with_area_only == 1.0  # 면적 없는 폐업 2건이 빠져 12개월 폐업이 없다
    report = baseline_report(fit_baseline(labels), labels)
    assert report["sample"] == 8
    assert report["area_missing_removed"] == 2


def test_missing_area_column_is_rejected():
    labels = pd.DataFrame(rows(3, 100, True)).drop(columns="area_sqm")
    with pytest.raises(ValueError, match="area_sqm"):
        select_sample(labels)


@pytest.mark.parametrize(
    "broken",
    [
        {"popup_confirmed": None},
        {"km_sample": "True"},
        {"category_id": "unknown"},
        {"duration_days": -1},
    ],
)
def test_broken_labels_are_rejected(broken):
    labels = pd.DataFrame(rows(2, 100, True) + rows(1, 100, True, **broken))
    with pytest.raises(ValueError):
        select_sample(labels)


def test_result_follows_contract():
    model = fit_baseline(pd.DataFrame(rows(30, 100, True) + rows(MIN_AT_RISK, 1200, False)))
    result = predict_survival(model, query())  # 계약 검사 포함
    assert result.available
    assert result.model_version == "km-baseline-20261106"
    assert (result.sample_size, result.interval_level, result.factors) == (130, 0.95, ())
    assert [p.month for p in result.points] == [12, 24, 36]
    for point in result.points:
        assert (point.method, point.scope) == ("km_baseline", "seoul_category")
        assert point.probability == point.baseline
        assert point.lower < point.probability < point.upper


@pytest.mark.parametrize(
    ("survivors", "available"), [(MIN_AT_RISK - 1, False), (MIN_AT_RISK, True)]
)
def test_min_at_risk(survivors, available):
    model = fit_baseline(pd.DataFrame(rows(500, 100, True) + rows(survivors, 1200, False)))
    assert predict_survival(model, query()).available is available


def test_insufficient_data_for_missing_category_and_early_as_of():
    model = fit_baseline(pd.DataFrame(rows(MIN_AT_RISK, 1200, False)))
    for q in (query("cafe"), query(as_of=date(2026, 11, 5))):
        result = predict_survival(model, q)
        assert (result.available, result.reason) == (False, REASON_INSUFFICIENT_DATA)
    assert predict_survival(model, query(as_of=date(2026, 11, 6))).available


def test_saved_model_loads_outside_the_training_process(tmp_path):
    """`python -m` 으로 저장한 파일을 다른 프로세스(백엔드)에서 읽는다."""
    labels = tmp_path / "survival_labels.csv"
    sample_labels().to_csv(labels, index=False, encoding="utf-8-sig")
    out = tmp_path / "out"
    command = [sys.executable, "-m", "ai_core.survival.baseline"]
    subprocess.run(
        [*command, "--labels", str(labels), "--out", str(out)], check=True, capture_output=True
    )
    model = load_survival_model(out / MODEL_FILENAME)
    for category in CATEGORY_IDS:
        assert predict_survival(model, query(category)).available
    report = json.loads((out / METRICS_FILENAME).read_text(encoding="utf-8"))
    assert set(report["categories"]) == set(CATEGORY_IDS)


def test_runs_without_arguments(capsys):
    assert main([]) == 0
    assert json.loads(capsys.readouterr().out)["model_version"] == "km-baseline-sample"


def test_existing_result_is_not_overwritten(tmp_path):
    (tmp_path / MODEL_FILENAME).write_bytes(b"keep")
    with pytest.raises(SystemExit):
        main(["--out", str(tmp_path)])
    assert (tmp_path / MODEL_FILENAME).read_bytes() == b"keep"
