from dataclasses import replace
from datetime import date

import pytest

from ai_core.predict import load_survival_model, predict_survival
from ai_core.survival.contract import (
    CATEGORY_IDS,
    HORIZON_MONTHS,
    REASON_MODEL_NOT_READY,
    Factor,
    LocationHistory,
    SurvivalQuery,
    SurvivalResult,
    WindowHistory,
)
from ai_core.survival.examples import EXAMPLE_INSUFFICIENT_DATA, EXAMPLE_SURVIVAL_RESULT

QUERY = SurvivalQuery(category_id="cafe", lat=37.5665, lng=126.978, as_of=date(2026, 11, 25))


class FixedModel:
    version = "test"

    def __init__(self, result: SurvivalResult):
        self.result = result

    def predict_survival(self, query: SurvivalQuery) -> SurvivalResult:
        return self.result


def test_category_ids_are_the_nine_food_categories():
    assert len(CATEGORY_IDS) == 9
    assert "pub_chicken" in CATEGORY_IDS


def test_without_model_returns_unavailable_without_probabilities(tmp_path):
    model = load_survival_model(tmp_path / "missing.joblib")
    result = predict_survival(model, QUERY)

    assert model is None
    assert result.available is False
    assert result.points == ()
    assert result.reason == REASON_MODEL_NOT_READY


@pytest.mark.parametrize(
    "query",
    [
        replace(QUERY, category_id="convenience_store"),
        replace(QUERY, lat=float("nan")),
        replace(QUERY, dong_code="1111"),
        replace(QUERY, area_sqm=0),
        replace(QUERY, area_sqm=float("nan")),
        replace(QUERY, area_sqm=1000.1),
        replace(QUERY, location_history=LocationHistory(-1, 0, 0)),
    ],
)
def test_invalid_query_raises_value_error(query):
    with pytest.raises(ValueError):
        predict_survival(None, query)


def test_example_results_follow_the_contract():
    EXAMPLE_SURVIVAL_RESULT.validate()
    EXAMPLE_INSUFFICIENT_DATA.validate()
    assert tuple(p.month for p in EXAMPLE_SURVIVAL_RESULT.points) == HORIZON_MONTHS


def test_to_dict_matches_a11_shape():
    body = EXAMPLE_SURVIVAL_RESULT.to_dict()

    assert set(body) == {"survival", "factors"}
    assert set(body["survival"]) == {
        "available",
        "model_version",
        "points",
        "interval_level",
        "sample_size",
        "reason",
    }
    assert set(body["survival"]["points"][0]) == {
        "month",
        "method",
        "scope",
        "probability",
        "lower",
        "upper",
        "baseline",
    }
    assert set(body["factors"][0]) == {"name", "direction", "contribution"}


def test_model_result_is_validated_before_returning():
    broken = replace(EXAMPLE_SURVIVAL_RESULT, points=EXAMPLE_SURVIVAL_RESULT.points[:2])

    assert predict_survival(FixedModel(EXAMPLE_SURVIVAL_RESULT), QUERY).available is True
    with pytest.raises(ValueError):
        predict_survival(FixedModel(broken), QUERY)


def test_baseline_result_has_no_factors():
    first = replace(
        EXAMPLE_SURVIVAL_RESULT.points[0],
        method="km_baseline",
        scope="seoul_category",
        probability=0.84,
    )
    baseline = replace(EXAMPLE_SURVIVAL_RESULT, points=(first, *EXAMPLE_SURVIVAL_RESULT.points[1:]))
    with pytest.raises(ValueError):
        baseline.validate()
    replace(baseline, factors=()).validate()


@pytest.mark.parametrize(
    ("index", "change"),
    [
        (0, {"method": "unknown"}),
        (0, {"scope": "unknown"}),
        # 24·36개월은 km_baseline 또는 logistic(SCRUM-279)만. km_baseline은 서울 업종 범위다
        (1, {"method": "lightgbm"}),
        (1, {"scope": "location_category"}),
        (1, {"baseline": 0.66}),
    ],
)
def test_each_point_follows_method_and_scope_rules(index, change):
    points = list(EXAMPLE_SURVIVAL_RESULT.points)
    points[index] = replace(points[index], **change)
    with pytest.raises(ValueError):
        replace(EXAMPLE_SURVIVAL_RESULT, points=tuple(points)).validate()


def test_valid_location_input_is_accepted():
    query = replace(QUERY, area_sqm=33.0, location_history=LocationHistory(4, 1, 1))
    assert predict_survival(FixedModel(EXAMPLE_SURVIVAL_RESULT), query).available is True
    window = replace(QUERY, area_sqm=33.0, location_history=WindowHistory(3, 1))
    assert predict_survival(FixedModel(EXAMPLE_SURVIVAL_RESULT), window).available is True
    with pytest.raises(ValueError):
        predict_survival(
            FixedModel(EXAMPLE_SURVIVAL_RESULT),
            replace(window, location_history=WindowHistory(1, -1)),
        )


def _all_logistic(probabilities):
    points = tuple(
        replace(p, method="logistic", scope="location_category", probability=v, lower=v, upper=v)
        for p, v in zip(EXAMPLE_SURVIVAL_RESULT.points, probabilities, strict=True)
    )
    return replace(EXAMPLE_SURVIVAL_RESULT, points=points)


def test_all_logistic_points_are_allowed_when_non_increasing():
    """1·2·3년 모두 로지스틱(SCRUM-279)이면 받되, 12 ≥ 24 ≥ 36개월이어야 한다."""
    _all_logistic((0.9, 0.7, 0.6)).validate()
    _all_logistic((0.9, 0.9, 0.6)).validate()
    with pytest.raises(ValueError):
        _all_logistic((0.7, 0.75, 0.6)).validate()


def test_at_most_three_factors_per_direction():
    four = tuple(Factor(name=f"f{i}", direction="risk", contribution=0.01) for i in range(4))
    with pytest.raises(ValueError):
        replace(EXAMPLE_SURVIVAL_RESULT, factors=four).validate()
