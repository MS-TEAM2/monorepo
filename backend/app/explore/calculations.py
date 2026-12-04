"""상권 탐색의 순수 계산. A42 가까운 지하철역의 거리와 도보 추정 분(SCRUM-364)."""

import math

# 분당 67m(시속 약 4km)로 걷는다고 보고 추정한다. 길 찾기 결과가 아니다(Notion A42).
WALK_METERS_PER_MINUTE = 67


def distance_meters(distance: float) -> int:
    """PostGIS가 준 거리(m, 실수)를 0.5에서 올리는 반올림으로 정수 미터로 바꾼다."""
    if distance < 0:
        raise ValueError("거리는 0 이상이어야 합니다")
    return math.floor(distance + 0.5)


def walk_minutes(distance_m: int) -> int:
    """ceil(distance_m ÷ 67). 바로 앞이어도 1분으로 보여 주도록 최소 1이다."""
    if distance_m < 0:
        raise ValueError("거리는 0 이상이어야 합니다")
    return max(1, -(-distance_m // WALK_METERS_PER_MINUTE))
