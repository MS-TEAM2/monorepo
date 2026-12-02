import json

import numpy as np
import pandas as pd
import pytest

from ai_core.survival import evaluate


@pytest.fixture(scope="module")
def data() -> pd.DataFrame:
    return evaluate.join(*evaluate.sample_data(rows_per_year=600))


def _row(**overrides) -> dict:
    row = {
        "cohort_year": 2023,
        "licensed_on": pd.Timestamp("2023-06-01"),
        "closed_on": pd.NaT,
        "obs_end": pd.Timestamp("2026-11-01"),
        "event": False,
        "m12_sample": True,
        "m12_exclude_reason": None,
        "popup_confirmed": False,
        "area_sqm": 30.0,
    }
    return row | overrides


def test_baseline_ignores_closures_after_cutoff():
    rows = pd.DataFrame(
        [
            _row(closed_on=pd.Timestamp("2025-02-01"), event=True),
            _row(closed_on=pd.Timestamp("2023-08-01"), event=True),
            _row(licensed_on=pd.Timestamp("2025-01-01"), cohort_year=2023),
        ]
    )

    got = evaluate.baseline_rows(rows, (2023,), "2024-12-31")

    assert got["event"].tolist() == [False, True]
    assert got["duration_days"].tolist() == [579, 61]


def test_baseline_drops_missing_area_popup_and_common_exclusions_but_keeps_missing_coordinates():
    rows = pd.DataFrame(
        [
            _row(m12_sample=False, m12_exclude_reason="area_missing_or_zero", area_sqm=None),
            _row(m12_sample=False, m12_exclude_reason="missing_coordinates"),
            _row(m12_sample=False, m12_exclude_reason="missing_coordinates", area_sqm=0),
            _row(m12_sample=False, m12_exclude_reason="unmapped_category"),
            _row(m12_sample=False, m12_exclude_reason="popup_confirmed", popup_confirmed=True),
        ]
    )

    assert evaluate.baseline_rows(rows, (2023,), "2024-12-31").index.tolist() == [1]


def test_rows_without_full_12_months_are_dropped_even_when_closed():
    late = {"licensed_on": pd.Timestamp("2025-12-01"), "cohort_year": 2025}
    rows = pd.DataFrame(
        [
            _row(**late, closed_on=pd.Timestamp("2026-01-01"), event=True),
            _row(licensed_on=pd.Timestamp("2025-10-01"), cohort_year=2025),
        ]
    )

    assert evaluate.model_rows(rows, (2025,)).index.tolist() == [1]


def test_train_rows_must_be_known_by_cutoff():
    rows = pd.DataFrame([_row(), _row(licensed_on=pd.Timestamp("2024-01-02"))])

    assert evaluate.model_rows(rows, (2023,), "2024-12-31").index.tolist() == [0]


def test_year_split_keeps_test_year_out_of_training(data, monkeypatch):
    seen = {}

    def spy(name, train, test):
        seen["train"] = set(train["cohort_year"])
        seen["test"] = set(test["cohort_year"])
        return np.full(len(test), 0.8)

    monkeypatch.setattr(evaluate, "model_predict", spy)
    evaluate.year_split(data, (2021, 2022), 2024, ["logistic_spot"])

    assert seen == {"train": {2021, 2022}, "test": {2024}}


def test_dong_cv_never_shares_a_dong(data, monkeypatch):
    held_out = []

    def spy(name, train, test):
        assert not set(train["dong_code"]) & set(test["dong_code"])
        held_out.extend(test.index)
        return np.full(len(test), 0.8)

    km_dongs = []
    original = evaluate.baseline_predict

    def km_spy(train, test):
        km_dongs.append(set(train["dong_code"]) & set(test["dong_code"]))
        return original(train, test)

    monkeypatch.setattr(evaluate, "model_predict", spy)
    monkeypatch.setattr(evaluate, "baseline_predict", km_spy)
    result = evaluate.dong_cv(data, ["logistic_spot"])

    assert km_dongs == [set()] * evaluate.CV_FOLDS
    assert len(held_out) == len(set(held_out)) == result["n"]


def test_dev_never_sees_final_test_year(data, monkeypatch):
    years = set()

    def spy(name, train, test):
        years.update(train["cohort_year"], test["cohort_year"])
        return np.linspace(0.5, 0.9, len(test))

    monkeypatch.setattr(evaluate, "model_predict", spy)
    evaluate.run_dev(data, ["logistic_spot", "logistic_addr"])

    assert 2025 not in years


def test_calibration_does_not_depend_on_row_order():
    rng = np.random.default_rng(0)
    predicted = rng.choice([0.7, 0.8, 0.9], 500)
    survived = rng.integers(0, 2, 500)
    order = rng.permutation(500)

    a = evaluate.calibration(survived, predicted)
    b = evaluate.calibration(survived[order], predicted[order])

    assert a["ece"] == pytest.approx(b["ece"])
    assert sum(x["n"] for x in a["bins"]) == 500


def test_calibration_of_constant_prediction():
    result = evaluate.calibration(np.array([1, 1, 1, 0]), np.full(4, 0.5))

    assert result["mean_gap"] == result["ece"] == pytest.approx(0.25)


@pytest.mark.parametrize(
    ("brier", "gap", "ece", "passes"),
    [
        (0.094, 0.01, 0.02, True),
        (0.096, 0.01, 0.02, False),  # 개선이 5% 미만
        (0.094, 0.021, 0.02, False),  # 평균 차이가 허용폭보다 나빠짐
        (0.094, 0.01, 0.031, False),  # ECE가 허용폭보다 나빠짐
    ],
)
def test_verdict(brier, gap, ece, passes):
    base = {"brier": 0.1, "calibration": {"mean_gap": 0.01, "ece": 0.02}}
    model = {"brier": brier, "calibration": {"mean_gap": gap, "ece": ece}}

    assert evaluate.verdict(model, base)["passes"] is passes


def test_select_prefers_lower_mean_brier_and_breaks_ties_with_spot():
    def stages(spot, addr):
        models = {"logistic_spot": {"brier": spot}, "logistic_addr": {"brier": addr}}
        return {"a": {"models": models}}

    assert evaluate.select(stages(0.2, 0.1)) == "logistic_addr"
    assert evaluate.select(stages(0.1, 0.1)) == "logistic_spot"


@pytest.mark.parametrize(
    ("dev", "final", "replace"), [(True, True, True), (False, True, False), (True, False, False)]
)
def test_replacement_needs_dev_and_final(data, monkeypatch, dev, final, replace):
    stage = {"models": {"logistic_spot": {"passes": final}}}
    monkeypatch.setattr(evaluate, "year_split", lambda *a: stage)

    got = evaluate.run_final(data, {"selected": "logistic_spot", "selected_passes_dev": dev})

    assert got["replace_baseline"] is replace


def test_missing_feature_stops(data):
    rows = data.head(5).copy()
    rows["spot_open_total"] = np.nan

    with pytest.raises(ValueError, match="빈 값"):
        evaluate.design(rows, "spot")


def test_cli_runs_dev_then_final_only_once(tmp_path, monkeypatch):
    monkeypatch.setattr(evaluate, "BOOTSTRAP_ROUNDS", 20)
    monkeypatch.setattr(evaluate, "candidate_names", lambda: list(evaluate.SELECTABLE))
    labels, features = evaluate.sample_data(rows_per_year=600)
    labels.to_csv(tmp_path / "labels.csv", index=False)
    features.to_csv(tmp_path / "features.csv", index=False)
    args = [
        "--labels", str(tmp_path / "labels.csv"),
        "--features", str(tmp_path / "features.csv"),
        "--out", str(tmp_path / "out"),
    ]  # fmt: skip

    with pytest.raises(SystemExit):  # 개발 검증 전에는 시험할 수 없다
        evaluate.main([*args, "--final"])
    assert evaluate.main(args) == 0
    assert evaluate.main([*args, "--final"]) == 0
    report = json.loads((tmp_path / "out" / evaluate.FINAL_REPORT).read_text(encoding="utf-8"))
    assert report["stage"]["test_year"] == 2025
    for again in (args, [*args, "--final"]):
        with pytest.raises(SystemExit):
            evaluate.main(again)


def test_cli_final_refuses_changed_data(tmp_path, monkeypatch):
    monkeypatch.setattr(evaluate, "BOOTSTRAP_ROUNDS", 20)
    monkeypatch.setattr(evaluate, "candidate_names", lambda: list(evaluate.SELECTABLE))
    labels, features = evaluate.sample_data(rows_per_year=600)
    labels.to_csv(tmp_path / "labels.csv", index=False)
    features.to_csv(tmp_path / "features.csv", index=False)
    args = [
        "--labels", str(tmp_path / "labels.csv"),
        "--features", str(tmp_path / "features.csv"),
        "--out", str(tmp_path / "out"),
    ]  # fmt: skip
    evaluate.main(args)
    features.iloc[::-1].to_csv(tmp_path / "features.csv", index=False)

    with pytest.raises(SystemExit):
        evaluate.main([*args, "--final"])
    assert not (tmp_path / "out" / evaluate.FINAL_REPORT).exists()


def test_smoke_without_arguments(monkeypatch, capsys):
    monkeypatch.setattr(evaluate, "BOOTSTRAP_ROUNDS", 20)

    assert evaluate.main([]) == 0
    assert "실제 성능이 아닙니다" in capsys.readouterr().out
