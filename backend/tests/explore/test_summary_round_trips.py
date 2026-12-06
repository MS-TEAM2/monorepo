"""A07 요약의 DB 왕복 줄이기(SCRUM-358). 업종 확인은 한 번만 하고, 반경 집계와 행정동 통계는
서로 다른 세션으로 동시에 실행한다. 실제 DB 없이 서비스 함수를 바꿔 끼워 순서를 본다."""

import asyncio
import functools
from contextlib import asynccontextmanager

import pytest

from app.errors import AppError
from app.explore import service
from app.explore.schemas import RadiusStats

WAIT = 1.0


def runs_async(test):
    """이 레포는 비동기 테스트 플러그인을 쓰지 않아 `asyncio.run`으로 한 번 실행한다."""

    @functools.wraps(test)
    def wrapper(*args, **kwargs):
        return asyncio.run(test(*args, **kwargs))

    return wrapper


class FakeSession:
    pass


REGION = service.FoundRegion(dong_code="11110515", dong_name="종로1.2.3.4가동", gu_name="종로구")
RADIUS = RadiusStats.model_validate(
    {
        "radius_m": 500,
        "same_category_count": 3,
        "opened_1y": {"status": "masked", "count": None, "display": "5건 미만"},
        "closed_1y": {"status": "masked", "count": None, "display": "5건 미만"},
        "base_date": None,
    }
)


@pytest.fixture
def calls(monkeypatch):
    """서비스가 부르는 하위 함수를 가짜로 바꾸고 불린 기록을 모은다."""
    record = {"categories": 0, "radius_db": None, "dong_db": None, "side": FakeSession()}

    async def find_region(db, lat, lng):
        return REGION

    async def requested_categories(db, requested):
        record["categories"] += 1
        return list(requested)

    @asynccontextmanager
    async def side_session(db):
        yield record["side"]

    monkeypatch.setattr(service, "find_region", find_region)
    monkeypatch.setattr(service, "requested_categories", requested_categories)
    monkeypatch.setattr(service, "_side_session", side_session)
    return record


def summary(db, *, logged_in):
    return service.get_area_summary(
        db, 37.5665, 126.978, 500, ["cafe"], logged_in=logged_in, population_suspended=False
    )


@runs_async
async def test_categories_are_checked_once(calls, monkeypatch):
    async def radius(db, lat, lng, radius_m, categories):
        return RADIUS

    async def dong(db, dong_code, categories, *, population_suspended):
        return None

    monkeypatch.setattr(service, "_radius_stats", radius)
    monkeypatch.setattr(service, "dong_stats", dong)

    await summary(FakeSession(), logged_in=True)

    assert calls["categories"] == 1


@runs_async
async def test_logged_out_opens_only_the_category_session(calls, monkeypatch):
    opened = []

    async def radius(db, lat, lng, radius_m, categories):
        return RADIUS

    async def dong(db, dong_code, categories, *, population_suspended):
        raise AssertionError("로그인 전에는 행정동 지표를 계산하지 않는다")

    @asynccontextmanager
    async def side_session(db):
        opened.append(db)
        yield calls["side"]

    monkeypatch.setattr(service, "_radius_stats", radius)
    monkeypatch.setattr(service, "dong_stats", dong)
    monkeypatch.setattr(service, "_side_session", side_session)

    result = await summary(FakeSession(), logged_in=False)

    assert result.dong_stats is None
    assert result.locked == ["dong_stats"]
    # 업종 확인만 따로 연 세션에서 한다. 행정동 지표용 세션은 열지 않는다.
    assert len(opened) == 1


@runs_async
async def test_region_and_categories_run_together(calls, monkeypatch):
    region_started, categories_started = asyncio.Event(), asyncio.Event()

    async def find_region(db, lat, lng):
        region_started.set()
        # 업종 확인이 시작되지 않으면(순서대로 실행하면) 여기서 막혀 시간이 초과된다.
        await asyncio.wait_for(categories_started.wait(), WAIT)
        return REGION

    async def requested_categories(db, requested):
        categories_started.set()
        await asyncio.wait_for(region_started.wait(), WAIT)
        return list(requested)

    async def radius(db, lat, lng, radius_m, categories):
        return RADIUS

    monkeypatch.setattr(service, "find_region", find_region)
    monkeypatch.setattr(service, "requested_categories", requested_categories)
    monkeypatch.setattr(service, "_radius_stats", radius)

    result = await summary(FakeSession(), logged_in=False)

    assert result.region.dong_code == REGION.dong_code


@runs_async
async def test_outside_seoul_is_400_even_when_categories_are_invalid(calls, monkeypatch):
    async def find_region(db, lat, lng):
        return None

    async def requested_categories(db, requested):
        raise AppError(422, "validation_error", "지원하지 않는 업종이 있습니다")

    monkeypatch.setattr(service, "find_region", find_region)
    monkeypatch.setattr(service, "requested_categories", requested_categories)

    with pytest.raises(AppError) as raised:
        await summary(FakeSession(), logged_in=False)

    # 서울 밖(400)이 업종 오류(422)보다 먼저다.
    assert (raised.value.status, raised.value.code) == (400, "out_of_service_area")


@runs_async
async def test_invalid_categories_are_422_inside_seoul(calls, monkeypatch):
    async def requested_categories(db, requested):
        raise AppError(422, "validation_error", "지원하지 않는 업종이 있습니다")

    monkeypatch.setattr(service, "requested_categories", requested_categories)

    with pytest.raises(AppError) as raised:
        await summary(FakeSession(), logged_in=False)

    assert (raised.value.status, raised.value.code) == (422, "validation_error")


@runs_async
async def test_empty_categories_outside_seoul_are_400(calls, monkeypatch):
    async def find_region(db, lat, lng):
        return None

    monkeypatch.setattr(service, "find_region", find_region)

    with pytest.raises(AppError) as raised:
        await service.get_area_summary(FakeSession(), 37.5665, 126.978, 500, [], logged_in=False)

    assert (raised.value.status, raised.value.code) == (400, "out_of_service_area")


@runs_async
async def test_radius_and_dong_run_together_on_different_sessions(calls, monkeypatch):
    radius_started, dong_started = asyncio.Event(), asyncio.Event()

    async def radius(db, lat, lng, radius_m, categories):
        calls["radius_db"] = db
        radius_started.set()
        # 행정동 통계가 시작되지 않으면(순서대로 실행하면) 여기서 막혀 시간이 초과된다.
        await asyncio.wait_for(dong_started.wait(), WAIT)
        return RADIUS

    async def dong(db, dong_code, categories, *, population_suspended):
        calls["dong_db"] = db
        dong_started.set()
        await asyncio.wait_for(radius_started.wait(), WAIT)
        return None

    monkeypatch.setattr(service, "_radius_stats", radius)
    monkeypatch.setattr(service, "dong_stats", dong)
    main = FakeSession()

    result = await summary(main, logged_in=True)

    assert result.radius_stats == RADIUS
    assert result.missing == ["dong_stats"]
    assert calls["radius_db"] is main
    assert calls["dong_db"] is calls["side"]
    assert calls["dong_db"] is not main


@runs_async
async def test_failure_in_one_side_cancels_the_other_and_keeps_the_error(calls, monkeypatch):
    dong_cancelled = asyncio.Event()

    async def radius(db, lat, lng, radius_m, categories):
        await asyncio.sleep(0)
        raise AppError(503, "service_unavailable", "데이터베이스에 연결할 수 없습니다")

    async def dong(db, dong_code, categories, *, population_suspended):
        try:
            await asyncio.sleep(WAIT * 5)
        except asyncio.CancelledError:
            dong_cancelled.set()
            raise

    monkeypatch.setattr(service, "_radius_stats", radius)
    monkeypatch.setattr(service, "dong_stats", dong)

    with pytest.raises(AppError) as raised:
        await asyncio.wait_for(summary(FakeSession(), logged_in=True), WAIT)

    # 오류 묶음이 아니라 원래 AppError가 나가야 라우트의 오류 처리가 그대로 동작한다.
    assert (raised.value.status, raised.value.code) == (503, "service_unavailable")
    assert dong_cancelled.is_set()


@runs_async
async def test_empty_categories_are_422_before_any_stats_query(calls, monkeypatch):
    async def radius(db, lat, lng, radius_m, categories):
        raise AssertionError("업종이 없으면 집계하지 않는다")

    monkeypatch.setattr(service, "_radius_stats", radius)

    with pytest.raises(AppError) as raised:
        await service.get_area_summary(FakeSession(), 37.5665, 126.978, 500, [], logged_in=True)

    assert (raised.value.status, raised.value.code) == (422, "validation_error")
    assert calls["categories"] == 0
