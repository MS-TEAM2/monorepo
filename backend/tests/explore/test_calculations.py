"""A42 거리·도보 분 계산 (SCRUM-364)."""

import pytest

from app.explore.calculations import WALK_METERS_PER_MINUTE, distance_meters, walk_minutes


@pytest.mark.parametrize(
    ("meters", "minutes"),
    [
        (0, 1),  # 바로 앞이어도 1분
        (1, 1),
        (67, 1),
        (68, 2),  # 넘으면 올림
        (134, 2),
        (135, 3),
        (230, 4),
        (1000, 15),  # 상한 경계: 1000 / 67 = 14.9…
    ],
)
def test_walk_minutes_rounds_up_with_minimum_one(meters, minutes):
    assert walk_minutes(meters) == minutes


def test_walk_speed_is_67_meters_per_minute():
    assert WALK_METERS_PER_MINUTE == 67


@pytest.mark.parametrize(
    ("distance", "meters"),
    [(0.0, 0), (0.49, 0), (0.5, 1), (86.6, 87), (229.5, 230), (999.49, 999), (999.5, 1000)],
)
def test_distance_meters_rounds_half_up(distance, meters):
    assert distance_meters(distance) == meters


@pytest.mark.parametrize("call", [lambda: walk_minutes(-1), lambda: distance_meters(-0.1)])
def test_negative_distance_is_rejected(call):
    with pytest.raises(ValueError):
        call()
