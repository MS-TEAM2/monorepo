"""서비스 생존모델(SCRUM-120). 데이터는 모두 가짜 값이다."""

import json
import subprocess
import sys
from datetime import date

import numpy as np
import pytest

from ai_core.predict import load_survival_model, predict_survival
from ai_core.survival import evaluate
from ai_core.survival.baseline import METRICS_FILENAME, MODEL_FILENAME, fit_baseline, sample_labels
from ai_core.survival.contract import (
    CATEGORY_IDS,
    REASON_INSUFFICIENT_DATA,
    LocationHistory,
    SurvivalQuery,
)
from ai_core.survival.model import FACTOR_GROUPS, fit_model, main, training_rows

ROUNDS = 30


@pytest.fixture(scope="module")
def data():
    """면적이 넓으면 생존, 자리의 조기 폐업이 많으면 폐업하는 가짜 자료."""
    labels, features = evaluate.sample_data()
    rng = np.random.default_rng(0)
    logit = (
        1.5
        + 1.2 * (np.log1p(labels["area_sqm"]) - 4.3)
        - 1.5 * (np.log1p(features["spot_early_close"]) - 1.3)
    )
    survived = rng.random(len(labels)) < 1 / (1 + np.exp(-logit))
    labels["label_12m"] = labels["label_12m"].where(
        labels["label_12m"].isna(), survived.astype(int)
    )
    return evaluate.join(labels, features)


@pytest.fixture(scope="module")
def baseline():
    return fit_baseline(sample_labels())


@pytest.fixture(scope="module")
def model(data, baseline):
    return fit_model(data, baseline, version="logistic-test", rounds=ROUNDS)


def query(area: float | None = 33.0, history=(3, 1, 1), category: str = "cafe", **kw):
    return SurvivalQuery(
        category_id=category,
        lat=37.5,
        lng=127.0,
        as_of=kw.get("as_of", date(2026, 11, 30)),
        area_sqm=area,
        location_history=None if history is None else LocationHistory(*history),
    )


def test_twelve_months_uses_logistic_and_later_months_use_baseline(model, baseline):
    result = predict_survival(model, query())  # 계약 검사 포함
    base = baseline.predict_survival(query())

    first = result.points[0]
    assert (first.method, first.scope) == ("logistic", "location_category")
    assert first.baseline == base.points[0].probability
    assert first.lower < first.probability < first.upper
    assert result.points[1:] == base.points[1:]
    assert (result.model_version, result.interval_level) == ("logistic-test", 0.95)
    assert result.sample_size == base.sample_size


@pytest.mark.parametrize("change", [{"area": None}, {"history": None}])
def test_missing_area_or_history_falls_back_to_baseline_without_factors(model, baseline, change):
    result = predict_survival(model, query(**change))

    assert {(p.method, p.scope) for p in result.points} == {("km_baseline", "seoul_category")}
    assert result.points == baseline.predict_survival(query(**change)).points
    assert result.factors == ()
    assert result.model_version == "logistic-test"


def test_busy_location_is_not_sent_to_baseline(model):
    """100m 팝업 규칙으로 나누지 않으며, 계약 입력에도 100m 값이 없다."""
    assert set(LocationHistory.__dataclass_fields__) == set(evaluate.SPOT_COLUMNS)
    assert predict_survival(model, query(history=(200, 50, 40))).points[0].method == "logistic"


def test_insufficient_baseline_means_unavailable(model):
    result = predict_survival(model, query(as_of=date(2020, 1, 1)))

    assert (result.available, result.reason) == (False, REASON_INSUFFICIENT_DATA)
    assert result.points == () and result.factors == ()


def test_prediction_matches_evaluation_setting(model, data):
    """SCRUM-119 평가와 같은 학습이면 같은 확률이 나온다."""
    rows = data[data["cohort_year"] == 2024].head(20)
    expected = evaluate.model_predict("logistic_spot", training_rows(data), rows)

    for (_, row), value in zip(rows.iterrows(), expected, strict=True):
        history = tuple(int(row[c]) for c in evaluate.SPOT_COLUMNS)
        q = query(area=float(row["area_sqm"]), history=history, category=row["category_id"])
        assert predict_survival(model, q).points[0].probability == pytest.approx(value, abs=5e-5)


def test_training_uses_only_2023_openings(model, data):
    rows = training_rows(data)

    assert set(rows["cohort_year"]) == {2023}
    assert model.train_n == len(rows)


def test_factors_group_area_and_spot_history(model):
    bad = predict_survival(model, query(area=10.0, history=(30, 10, 25))).factors
    good = predict_survival(model, query(area=200.0, history=(0, 0, 0))).factors

    assert {f.name for f in bad} == {f.name for f in good} == set(FACTOR_GROUPS)
    assert {f.direction for f in bad} == {"risk"}
    assert {f.direction for f in good} == {"positive"}
    for factors in (bad, good):
        sizes = [f.contribution for f in factors]
        assert sizes == sorted(sizes, reverse=True) and min(sizes) > 0


def test_category_is_not_a_factor(model):
    for category in CATEGORY_IDS:
        names = {f.name for f in predict_survival(model, query(category=category)).factors}
        assert names <= set(FACTOR_GROUPS)


def test_same_seed_gives_same_model(model, data, baseline):
    again = fit_model(data, baseline, version="logistic-test", rounds=ROUNDS)

    assert predict_survival(again, query()) == predict_survival(model, query())


def test_run_without_arguments_succeeds():
    done = subprocess.run(
        [sys.executable, "-m", "ai_core.survival.model"], capture_output=True, text=True
    )

    assert done.returncode == 0, done.stderr
    assert json.loads(done.stdout)["model_version"] == "logistic-sample"


def test_cli_with_files_saves_model_the_backend_can_load(tmp_path):
    labels, features = evaluate.sample_data(rows_per_year=1800)
    # 실제 라벨처럼 한 파일에 12개월 열과 Kaplan-Meier 열이 함께 있게 만든다.
    km = sample_labels(rows_per_category=len(labels) // len(CATEGORY_IDS))
    for column in ("duration_days", "km_sample"):
        labels[column] = km[column].to_numpy()
    labels["category_id"] = km["category_id"].to_numpy()
    labels["event"] = km["event"].to_numpy()
    paths = tmp_path / "labels.csv", tmp_path / "features.csv"
    labels.to_csv(paths[0], index=False, encoding="utf-8-sig")
    features.to_csv(paths[1], index=False, encoding="utf-8-sig")
    out = tmp_path / "out"
    args = ["--labels", str(paths[0]), "--features", str(paths[1]), "--out", str(out)]

    assert main(args) == 0
    loaded = load_survival_model(out / MODEL_FILENAME)
    assert type(loaded).__module__ == "ai_core.survival.model"
    assert predict_survival(loaded, query()).points[0].method == "logistic"
    report = json.loads((out / METRICS_FILENAME).read_text(encoding="utf-8"))
    assert report["data_sha256"].keys() == {"labels", "features"}
    with pytest.raises(SystemExit):  # 덮어쓰지 않는다
        main(args)
