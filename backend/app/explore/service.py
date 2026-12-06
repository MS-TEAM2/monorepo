"""상권 탐색 업무 규칙. A03·A04는 SCRUM-100, A05는 SCRUM-102, A07 반경 지표는 SCRUM-111,
A07 행정동 지표와 요약은 SCRUM-113에서 구현했다. 로그인 전 제한은 SCRUM-183."""

import asyncio
from dataclasses import dataclass
from datetime import date
from types import SimpleNamespace

from sqlalchemy import Date, Integer, Numeric, cast, extract, func, literal_column, or_, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.data_status.models import IngestRun
from app.db import side_session as _side_session
from app.diagnoses.calculations import round_half_away
from app.errors import AppError
from app.explore.calculations import distance_meters, walk_minutes
from app.explore.models import (
    Category,
    CategoryMapping,
    Geography,
    Region,
    RegionCodeMapping,
    RegionPopulation,
    RegionSale,
    RegionStoreStat,
    StatRegion,
    Store,
    SubwayStation,
)
from app.explore.schemas import (
    AreaRegion,
    AreaSummaryResponse,
    BoundaryGeometry,
    CategoryCount,
    CategoryItem,
    CategoryListResponse,
    CountValue,
    DongStats,
    NearestStation,
    NearestStationResponse,
    RadiusStats,
    RegionBoundaryResponse,
    RegionResolveResponse,
    SourceRegion,
    StoreItem,
    StoreListResponse,
)


def _database_error() -> AppError:
    return AppError(503, "service_unavailable", "데이터베이스에 연결할 수 없습니다")


@dataclass(frozen=True)
class FoundRegion:
    dong_code: str
    dong_name: str
    gu_name: str


async def list_categories(db: AsyncSession) -> CategoryListResponse:
    """A03. 사용 중인 업종만 표시 순서대로 준다."""
    query = (
        select(Category.id, Category.name)
        .where(Category.is_active)
        .order_by(Category.sort_order, Category.id)
    )
    try:
        rows = (await db.execute(query)).all()
    except SQLAlchemyError:
        # 원래 예외에 접속 정보가 섞일 수 있어 `from None`으로 연결을 끊는다.
        raise _database_error() from None
    return CategoryListResponse(items=[CategoryItem(id=row.id, name=row.name) for row in rows])


async def find_region(db: AsyncSession, lat: float, lng: float) -> FoundRegion | None:
    """좌표가 들어 있는 현재 행정동. 서울 밖이면 None.

    A05·A07·A09의 서울 밖 판정도 이 함수를 쓴다. 현재 경계(`is_active`)만 보며, 경계선 위의
    점처럼 두 동에 걸치면 `dong_code`가 작은 쪽으로 정해 결과가 늘 같게 한다.
    """
    point = func.ST_SetSRID(func.ST_MakePoint(lng, lat), 4326)
    query = (
        select(Region.dong_code, Region.dong_name, Region.gu_name)
        .where(Region.is_active, func.ST_Covers(Region.boundary, point))
        .order_by(Region.dong_code)
        .limit(1)
    )
    try:
        row = (await db.execute(query)).first()
    except SQLAlchemyError:
        raise _database_error() from None
    if row is None:
        return None
    return FoundRegion(dong_code=row.dong_code, dong_name=row.dong_name, gu_name=row.gu_name)


async def resolve_region(db: AsyncSession, lat: float, lng: float) -> RegionResolveResponse:
    """A04. 서울 밖이면 200과 `supported: false`이고 나머지는 null이다."""
    region = await find_region(db, lat, lng)
    if region is None:
        return RegionResolveResponse(dong_code=None, dong_name=None, gu_name=None, supported=False)
    return RegionResolveResponse(
        dong_code=region.dong_code,
        dong_name=region.dong_name,
        gu_name=region.gu_name,
        supported=True,
    )


# A38 경계를 화면에 그릴 수 있게 줄이는 허용 오차(도). 약 4m이며 프로토타입이 쓰던 값이다.
# 실제 경계의 응답 크기를 재고 필요하면 조정한다(SCRUM-303).
BOUNDARY_TOLERANCE_DEG = 0.00004
# 좌표 소수 자릿수. 6자리는 약 0.1m다.
BOUNDARY_DECIMALS = 6


def boundary_source(version: date) -> str:
    """경계 기준일로 출처 표시 문구를 만든다(CC BY 4.0).

    경계 적재(`ai_core.ingest.boundaries`)는 파일 이름의 `ver20XXXXXX`를 기준일로 읽으므로 둘은
    같은 날이다. `regions`에는 문구 컬럼이 없어 기준일에서 만든다.
    """
    return f"통계청 SGIS 행정동 경계 (vuski/admdongkor ver{version:%Y%m%d} 가공, CC BY 4.0)"


async def get_region_boundary(db: AsyncSession, dong_code: str) -> RegionBoundaryResponse:
    """A38. 현재 행정동의 경계를 화면에 그릴 수 있게 줄여서 준다. 없거나 현재 경계가 아니면 404.

    PostGIS에서 줄이고(`ST_SimplifyPreserveTopology`) 좌표를 줄여 GeoJSON으로 받는다. 줄이면 단일
    다각형이 될 수 있어 `ST_Multi`로 항상 MultiPolygon으로 맞춘다.
    """
    simplified = func.ST_Multi(
        func.ST_SimplifyPreserveTopology(Region.boundary, BOUNDARY_TOLERANCE_DEG)
    )
    query = select(
        Region.dong_code,
        Region.dong_name,
        Region.gu_name,
        Region.boundary_version,
        func.ST_AsGeoJSON(simplified, BOUNDARY_DECIMALS).label("geojson"),
    ).where(Region.dong_code == dong_code, Region.is_active)
    try:
        row = (await db.execute(query)).first()
    except SQLAlchemyError:
        raise _database_error() from None
    if row is None:
        raise AppError(404, "not_found", "행정동을 찾을 수 없습니다")
    return RegionBoundaryResponse(
        dong_code=row.dong_code,
        dong_name=row.dong_name,
        gu_name=row.gu_name,
        boundary_version=row.boundary_version,
        source=boundary_source(row.boundary_version),
        boundary=BoundaryGeometry.model_validate_json(row.geojson),
    )


def _point(lat: float, lng: float):
    return func.ST_SetSRID(func.ST_MakePoint(lng, lat), 4326)


def _within_radius(lat: float, lng: float, radius: int):
    """좌표가 있고 반경 안인 매장 조건과 거리 식. A05와 A07이 같은 기준을 쓴다."""
    center = cast(_point(lat, lng), Geography())
    # ix_stores_location_geography(GIST)를 타도록 인덱스와 같은 식으로 쓴다.
    location = cast(Store.location, Geography())
    conditions = (Store.location.is_not(None), func.ST_DWithin(location, center, radius))
    return conditions, func.ST_Distance(location, center)


def _within_dong(lat: float, lng: float, dong_code: str):
    """좌표가 있고 그 행정동 경계 안인 매장 조건과 거리 식. 거리 기준은 반경 조회와 같다."""
    center = cast(_point(lat, lng), Geography())
    boundary = select(Region.boundary).where(Region.dong_code == dong_code).scalar_subquery()
    conditions = (Store.location.is_not(None), func.ST_Covers(boundary, Store.location))
    return conditions, func.ST_Distance(cast(Store.location, Geography()), center)


async def _require_active_dong(db: AsyncSession, dong_code: str) -> None:
    """현재 경계인 행정동이 아니면 404."""
    found = await db.execute(
        select(Region.dong_code).where(Region.dong_code == dong_code, Region.is_active)
    )
    if found.first() is None:
        raise AppError(404, "not_found", "행정동을 찾을 수 없습니다")


async def requested_categories(db: AsyncSession, requested: list[str] | None) -> list[str]:
    """요청한 업종을 순서대로 중복 없이. 없으면 사용 중인 업종 전체. 모르는 업종은 422."""
    active = list(
        (
            await db.execute(
                select(Category.id).where(Category.is_active).order_by(Category.sort_order)
            )
        ).scalars()
    )
    if not requested:
        return active
    unique = list(dict.fromkeys(requested))
    if set(unique) - set(active):
        raise AppError(422, "validation_error", "지원하지 않는 업종이 있습니다")
    return unique


def _stores_base_date_query(categories: list[str]):
    """조회 업종의 매장이 나오는 원천(인허가 종류)의 마지막 성공 기준일 중 가장 이른 날.

    성공한 원천만으로 계산하고, 하나도 성공하지 않았으면 NULL이다. 값을 읽는 문장과, 다른 문장
    안에 끼워 넣는 식(`.scalar_subquery()`) 둘 다에 쓴다.
    """
    # 원천 general·rest·bakery는 수집 이력에서 stores_general 등으로 적는다.
    datasets = (
        select(func.concat("stores_", CategoryMapping.source))
        .where(
            CategoryMapping.mapping_status == "mapped",
            CategoryMapping.category_id.in_(categories),
        )
        .distinct()
    )
    latest = (
        select(func.max(IngestRun.base_date).label("base_date"))
        .where(
            IngestRun.status == "succeeded",
            IngestRun.base_date.is_not(None),
            IngestRun.dataset.in_(datasets),
        )
        .group_by(IngestRun.dataset)
        .subquery()
    )
    return select(func.min(latest.c.base_date))


async def _stores_base_date(db: AsyncSession, categories: list[str]):
    """`_stores_base_date_query`의 값. 하나도 성공하지 않았으면 None이다."""
    return (await db.execute(_stores_base_date_query(categories))).scalar_one()


async def all_licenses_base_date(db: AsyncSession, sources: list[str]) -> date | None:
    """`sources` 원천 전체의 마지막 성공 기준일 중 가장 이른 날.

    `_stores_base_date`와 달리 하나라도 성공한 적이 없으면 None이다. 자리 이력처럼 업종과 상관없이
    세는 값은 원천이 빠지면 '이력 없음'과 구분할 수 없다.
    """
    latest = (
        await db.execute(
            select(func.max(IngestRun.base_date))
            .where(
                IngestRun.status == "succeeded",
                IngestRun.base_date.is_not(None),
                IngestRun.dataset.in_([f"stores_{source}" for source in sources]),
            )
            .group_by(IngestRun.dataset)
        )
    ).scalars()
    dates = latest.all()
    return min(dates) if len(dates) == len(sources) else None


async def licenses_near(
    db: AsyncSession, lat: float, lng: float, radius: float, licensed_before: date
) -> list[dict]:
    """반경 안에서 `licensed_before`보다 앞서 인허가된 매장. 상태·업종으로 거르지 않는다.

    생존모델은 원천 좌표로 학습했으므로 같은 지번 등으로 채운 좌표는 뺀다. 출처를 적지 않는
    이전 수집이 넣은 행(NULL)은 원천 좌표다.
    """
    in_radius, _ = _within_radius(lat, lng, radius)
    source_only = or_(Store.location_source.is_(None), Store.location_source == "source")
    rows = await db.execute(
        select(
            Store.source,
            Store.name,
            Store.source_type,
            Store.category_id,
            Store.licensed_on,
            Store.closed_on,
            Store.road_address,
            Store.lot_address,
            func.ST_Y(Store.location).label("lat"),
            func.ST_X(Store.location).label("lon"),
        ).where(*in_radius, source_only, Store.licensed_on < licensed_before)
    )
    return [dict(row) for row in rows.mappings().all()]


# 폐업 매장은 영업 중 매장과 달리 `limit`이 없다. 지도에 한꺼번에 그릴 수 있는 수로 막는다.
MAX_CLOSED_ITEMS = 500


def _store_columns(distance):
    return (
        Store.source,
        Store.management_no,
        Store.name,
        Store.category_id,
        cast(extract("year", Store.licensed_on), Integer).label("licensed_year"),
        func.ST_Y(Store.location).label("lat"),
        func.ST_X(Store.location).label("lng"),
        # double의 round는 동률 처리가 플랫폼마다 달라 numeric으로 바꿔 반올림한다.
        cast(func.round(cast(distance, Numeric)), Integer).label("distance_m"),
        Store.closed_on,
    )


def _mask_closed_name(name: str | None) -> str | None:
    """폐업 매장 상호는 두 번째 글자만 O로 가리고 나머지는 그대로 준다 (SCRUM-368)."""
    if not name or len(name) < 2:
        return name
    return name[0] + "O" + name[2:]


def _store_item(row, status: str) -> StoreItem:
    return StoreItem(
        id=f"{row.source}:{row.management_no}",
        name=_mask_closed_name(row.name) if status == "closed" else row.name,
        category_id=row.category_id,
        licensed_year=row.licensed_year,
        lat=row.lat,
        lng=row.lng,
        distance_m=row.distance_m,
        status=status,
        closed_on=row.closed_on if status == "closed" else None,
    )


def _in_last_year_sql(column, base):
    """`_in_last_year`와 같은 규칙을 기준일 식(`base`)으로 쓴다. 기준일이 NULL이면 거짓이다.

    1년 전 같은 날은 `one_year_before`처럼 2월 29일이면 2월 28일로 본다(PostgreSQL도 같다).
    """
    start = cast(base - literal_column("interval '1 year'"), Date)
    return (column > start) & (column <= base)


async def _load_stores(
    db: AsyncSession,
    sides: tuple[AsyncSession, AsyncSession, AsyncSession],
    in_area,
    distance,
    requested: list[str],
    limit: int,
):
    """A05가 읽는 값을 가능한 한 적은 왕복으로 읽는다(SCRUM-391, 394, 401).

    업종별 집계, 영업 중 목록, 폐업 목록, 조회 기준일은 서로 독립이라 세션을 나눠 동시에
    실행한다. 개업·폐업 집계와 폐업 목록의 조건에 쓰는 기준일은 파이썬으로 먼저 읽지 않고 같은
    문장 안의 서브쿼리로 구한다. 기준일이 없으면(NULL) 조건이 거짓이라 개업·폐업은 0이고 폐업
    목록은 비며, 기준일은 따로 읽어 응답에 준다. 영업 중 수·개업 수·폐업 수는 같은 범위를 세는
    값이라 한 번의 스캔으로 함께 센다. 폐업 목록은 폐업이 5건 이상일 때만 쓰지만, 그 판단을
    기다리면 왕복이 하나 더 들어 먼저 읽어 두고 5건 미만이면 버린다. 한쪽이 실패하면 나머지를
    취소하고 그 오류를 그대로 올린다.
    """
    counts_db, closed_db, base_db = sides
    base = _stores_base_date_query(requested).scalar_subquery()
    open_conditions = (Store.status == "open", Store.category_id.in_(requested), *in_area)
    area_conditions = (Store.category_id.in_(requested), *in_area)
    closed_filter = (Store.status == "closed") & _in_last_year_sql(Store.closed_on, base)

    async def counts(session: AsyncSession):
        result = await session.execute(
            select(
                Store.category_id,
                func.count().filter(Store.status == "open"),
                # 개업은 인허가일 기준이며 지금 폐업했어도 센다(A07 `radius_stats`와 같다).
                func.count().filter(_in_last_year_sql(Store.licensed_on, base)),
                func.count().filter(closed_filter),
            )
            .where(*area_conditions)
            .group_by(Store.category_id)
        )
        rows = result.all()
        counted = {row[0]: row[1] for row in rows if row[1] > 0}
        return counted, sum(row[2] for row in rows), sum(row[3] for row in rows)

    async def open_rows(session: AsyncSession):
        result = await session.execute(
            select(*_store_columns(distance))
            .where(*open_conditions)
            .order_by(distance, Store.source, Store.management_no)
            .limit(limit)
        )
        return result.all()

    async def closed_rows(session: AsyncSession):
        result = await session.execute(
            select(*_store_columns(distance))
            .where(closed_filter, *area_conditions)
            .order_by(distance, Store.source, Store.management_no)
            .limit(MAX_CLOSED_ITEMS)
        )
        return result.all()

    try:
        async with asyncio.TaskGroup() as group:
            counts_task = group.create_task(counts(counts_db))
            rows_task = group.create_task(open_rows(db))
            closed_task = group.create_task(closed_rows(closed_db))
            base_task = group.create_task(_stores_base_date(base_db, requested))
    except BaseExceptionGroup as failed:
        raise failed.exceptions[0] from None
    counted, opened, closed = counts_task.result()
    closed_items = closed_task.result() if closed >= MIN_EXACT_COUNT else []
    return counted, rows_task.result(), base_task.result(), opened, closed, closed_items


async def _check_stores_request(
    db: AsyncSession,
    categories_db: AsyncSession,
    dong_db: AsyncSession,
    lat: float,
    lng: float,
    categories: list[str] | None,
    dong_code: str | None,
) -> list[str]:
    """서울 안 판정, 행정동 확인, 업종 확인은 서로 독립이라 세션을 나눠 동시에 실행한다(SCRUM-401).

    오류 우선순위는 그대로다. DB 오류, 서울 밖(400), 없는 행정동(404), 업종 오류(422) 순이라
    세 결과(오류 포함)를 모두 받은 뒤 이 순서로 판단한다. 확인한 업종 목록을 준다.
    """

    async def checked(call):
        try:
            return await call
        except SQLAlchemyError:
            raise _database_error() from None

    async def nothing():
        return None

    region, dong, requested = await asyncio.gather(
        find_region(db, lat, lng),
        checked(_require_active_dong(dong_db, dong_code)) if dong_code is not None else nothing(),
        checked(requested_categories(categories_db, categories)),
        return_exceptions=True,
    )
    if isinstance(region, BaseException):
        raise region
    if region is None:
        raise AppError(400, "out_of_service_area", "서비스 지역(서울) 밖입니다")
    if isinstance(dong, BaseException):
        raise dong
    if isinstance(requested, BaseException):
        raise requested
    return requested


async def list_stores(
    db: AsyncSession,
    lat: float,
    lng: float,
    radius: int,
    categories: list[str] | None,
    limit: int,
    dong_code: str | None = None,
) -> StoreListResponse:
    """A05. 영업 중 매장과 최근 1년 폐업 매장을 가까운 순으로 준다.

    범위는 `dong_code`가 있으면 그 행정동 경계 안, 없으면 반경 안이다. 둘 다 업종이 매핑되고
    좌표가 있는 매장만 본다. `total`과 `category_counts`는 영업 중 매장의 `limit`으로 자르기 전
    기준이다. 폐업은 `base_date`를 포함해 거슬러 1년 안에 폐업한 매장이며, 5건 미만이면 값과
    목록을 모두 숨긴다.
    """
    try:
        async with _side_session(db) as side1, _side_session(db) as side2:
            async with _side_session(db) as side3:
                requested = await _check_stores_request(
                    db, side1, side2, lat, lng, categories, dong_code
                )
                if dong_code is not None:
                    in_area, distance = _within_dong(lat, lng, dong_code)
                else:
                    in_area, distance = _within_radius(lat, lng, radius)
                (
                    counted,
                    rows,
                    base_date,
                    opened_count,
                    closed_count,
                    closed_rows,
                ) = await _load_stores(
                    db, (side1, side2, side3), in_area, distance, requested, limit
                )
    except SQLAlchemyError:
        raise _database_error() from None

    items = [_store_item(row, "open") for row in rows]
    total = sum(counted.values())
    return StoreListResponse(
        total=total,
        returned=len(items),
        truncated=total > len(items),
        category_counts=[
            CategoryCount(category_id=category_id, count=counted.get(category_id, 0))
            for category_id in requested
        ],
        opened_1y=count_value(opened_count, base_date),
        closed_1y=count_value(closed_count, base_date),
        base_date=base_date,
        items=[*items, *(_store_item(row, "closed") for row in closed_rows)],
    )


# 5건 미만은 정확한 값을 내려보내지 않는다(기획서 S03, API 명세서 A07).
MIN_EXACT_COUNT = 5


def count_value(count: int, base_date: date | None) -> CountValue:
    """최근 1년 개업·폐업 수의 표시. 기준일이 없으면 최근 1년을 확인할 수 없어 숨긴다."""
    if base_date is None:
        return CountValue(status="unavailable", count=None, display="자료 없음")
    if count < MIN_EXACT_COUNT:
        return CountValue(status="masked", count=None, display="5건 미만")
    return CountValue(status="exact", count=count, display=f"{count:,}")


def one_year_before(day: date) -> date:
    """1년 전 같은 날. 2월 29일은 2월 28일로 본다."""
    try:
        return day.replace(year=day.year - 1)
    except ValueError:
        return day.replace(year=day.year - 1, day=28)


def _in_last_year(column, base_date: date):
    """`base_date`를 포함해 거슬러 1년 안(1년 전 같은 날은 제외)."""
    return (column > one_year_before(base_date)) & (column <= base_date)


async def radius_stats(
    db: AsyncSession, lat: float, lng: float, radius: int, categories: list[str]
) -> RadiusStats:
    """업종을 확인한 뒤 `_radius_stats`로 계산한다. 이미 확인했으면 `_radius_stats`를 쓴다."""
    try:
        requested = await requested_categories(db, categories)
    except SQLAlchemyError:
        raise _database_error() from None
    return await _radius_stats(db, lat, lng, radius, requested)


async def _radius_stats(
    db: AsyncSession, lat: float, lng: float, radius: int, requested: list[str]
) -> RadiusStats:
    """A07 `radius_stats`. 선택한 업종의 반경 안 영업 중 매장 수와 최근 1년 개업·폐업 수.

    `requested`는 `requested_categories`로 이미 확인한 업종이다. 요약은 같은 확인을 두 번 하지
    않으려고 이 함수를 바로 부른다(SCRUM-358).

    업종이 여러 개면 업종 전체의 합계다. 5건 미만 마스킹도 합계에 적용하고, 기준일은 선택한
    업종의 자료 기준일 중 가장 이른 날이다.

    최근 1년은 `base_date`를 포함해 거슬러 센다(1년 전 같은 날은 포함하지 않는다). 개업 수는
    지금 폐업했어도 세고, 폐업 수는 폐업일로 센다. 서울 밖 판정은 요약 API(SCRUM-113)가 한다.
    """
    try:
        in_radius, _ = _within_radius(lat, lng, radius)
        same_category = (Store.category_id.in_(requested), *in_radius)
        # 기준일을 따로 읽으면 왕복이 하나 늘어, 같은 문장 안에서 구해 조건에 쓴다(SCRUM-395).
        # 기준일이 없으면(NULL) 조건이 모두 거짓이라 개업·폐업은 0이고 아래에서 숨긴다. 1년 전
        # 같은 날은 `one_year_before`처럼 2월 29일이면 2월 28일로 본다(PostgreSQL도 같다).
        base = _stores_base_date_query(requested).scalar_subquery()
        start = cast(base - literal_column("interval '1 year'"), Date)
        opened_filter = (Store.licensed_on > start) & (Store.licensed_on <= base)
        closed_filter = (
            (Store.status == "closed") & (Store.closed_on > start) & (Store.closed_on <= base)
        )
        same_count, opened, closed, base_date = (
            await db.execute(
                select(
                    func.count().filter(Store.status == "open"),
                    func.count().filter(opened_filter),
                    func.count().filter(closed_filter),
                    base.label("base_date"),
                ).where(*same_category)
            )
        ).one()
    except SQLAlchemyError:
        raise _database_error() from None

    return RadiusStats(
        radius_m=radius,
        same_category_count=same_count,
        opened_1y=count_value(opened, base_date),
        closed_1y=count_value(closed, base_date),
        base_date=base_date,
    )


# --- A07 행정동 지표 ---

STORE_STATS, SALES, POPULATION = "region_store_stats", "region_sales", "region_population"
TIME_KEYS = ("00_06", "06_11", "11_14", "14_17", "17_21", "21_24")
AGE_KEYS = ("10", "20", "30", "40", "50", "60_plus")
# SCRUM-110 확인: 추정매출은 분기(3개월) 합계, 유동인구는 일평균의 3배다.
QUARTER_MONTHS = 3
SALES_UNIT_VERIFIED = True
# 값이 없을 때 `missing`에 넣는 DongStats 필드
NULLABLE_DONG_FIELDS = (
    "population_quarter",
    "floating_population",
    "population_by_time",
    "population_by_age",
    "population_per_store",
    "avg_sales_per_store",
    "open_rate",
    "close_rate",
    "franchise_ratio",
)


@dataclass(frozen=True)
class Quarters:
    quarter: str
    population_quarter: str | None
    population_reference_only: bool


def choose_quarters(latest: dict[str, str], population_suspended: bool) -> Quarters | None:
    """점포·추정매출·유동인구 수집이 모두 성공한 가장 최근 분기. 동마다 고르지 않는다.

    `latest`는 자료별 마지막 성공 분기다. 유동인구가 중단됐으면 분기는 점포·매출로 고르고
    유동인구는 마지막 정상 분기를 참고로만 쓴다. 고를 수 없으면 None이다.
    """
    stores, sales, population = latest.get(STORE_STATS), latest.get(SALES), latest.get(POPULATION)
    if stores is None or sales is None:
        return None
    quarter = min(stores, sales)
    if population_suspended:
        return Quarters(quarter, population, population_reference_only=True)
    if population is None:
        return None
    quarter = min(quarter, population)
    return Quarters(quarter, quarter, population_reference_only=False)


def daily_average(value: int) -> int:
    """원천 유동인구(일평균의 3배)를 화면의 일평균으로 바꾼다."""
    return round_half_away(value, QUARTER_MONTHS)


def _ratio(numerator: int | None, denominator: int) -> float | None:
    if numerator is None or denominator <= 0:
        return None
    return numerator / denominator


def _sum_keys(rows: list[dict], keys: tuple[str, ...]) -> dict[str, int] | None:
    """원천 동 여러 곳의 JSON 값을 키별로 더해 일평균으로 바꾼다. 값이 하나라도 없으면 None."""
    total = dict.fromkeys(keys, 0)
    for row in rows:
        for key in keys:
            value = row.get(key)
            if value is None:
                return None
            total[key] += value
    return {key: daily_average(value) for key, value in total.items()}


@dataclass(frozen=True)
class StoreStatRow:
    similar_store_count: int
    franchise_count: int
    opened_count: int | None
    closed_count: int | None
    open_rate: float | None
    close_rate: float | None


@dataclass(frozen=True)
class PopulationRow:
    total: int
    by_time: dict
    by_age: dict


def combine_dong_values(
    store_stats: list[StoreStatRow],
    sales_amounts: list[int],
    population: list[PopulationRow],
    same_quarter: bool,
) -> dict:
    """원천 동의 값을 현재 행정동 하나의 값으로 만든다.

    합쳐진 동(원천 여러 곳)은 건수·금액·인구를 더하고 비율을 다시 계산한다. 원천이 한 곳이면
    개업·폐업률은 원천 값을 그대로 쓴다. 점포당 값의 분모는 프랜차이즈를 포함한
    `similar_store_count`다. 행이 없는 원천 동은 0으로 본다(서울시는 점포가 없으면 줄을 만들지
    않는다).
    """
    similar = sum(row.similar_store_count for row in store_stats)
    if len(store_stats) == 1:
        (row,) = store_stats
        open_rate, close_rate = row.open_rate, row.close_rate
    else:
        opened = [row.opened_count for row in store_stats]
        closed = [row.closed_count for row in store_stats]
        open_rate = _ratio(None if None in opened else sum(opened), similar)
        close_rate = _ratio(None if None in closed else sum(closed), similar)
    franchise_ratio = (
        _ratio(sum(row.franchise_count for row in store_stats), similar) if store_stats else None
    )

    avg_sales = None
    if SALES_UNIT_VERIFIED and sales_amounts and similar > 0:
        avg_sales = round_half_away(sum(sales_amounts), similar * QUARTER_MONTHS)

    floating = by_time = by_age = per_store = None
    if population:
        raw_total = sum(row.total for row in population)
        floating = daily_average(raw_total)
        by_time = _sum_keys([row.by_time for row in population], TIME_KEYS)
        by_age = _sum_keys([row.by_age for row in population], AGE_KEYS)
        if same_quarter and similar > 0:
            per_store = round_half_away(raw_total, similar * QUARTER_MONTHS)

    return {
        "floating_population": floating,
        "population_by_time": by_time,
        "population_by_age": by_age,
        "population_per_store": per_store,
        "avg_sales_per_store": avg_sales,
        "sales_unit_verified": SALES_UNIT_VERIFIED,
        "open_rate": open_rate,
        "close_rate": close_rate,
        "franchise_ratio": franchise_ratio,
    }


def missing_dong_fields(stats: DongStats) -> list[str]:
    return [name for name in NULLABLE_DONG_FIELDS if getattr(stats, name) is None]


def _json_rows(query):
    """행들을 JSON 배열 한 값으로 모아 문장 하나로 여러 표를 읽게 한다(없으면 빈 배열)."""
    return func.coalesce(query, literal_column("'[]'::json"))


async def _quarters_and_mappings(db: AsyncSession, dong_code: str):
    """자료별 마지막 성공 분기와, 이 행정동의 매핑 전체를 한 문장으로 읽는다(SCRUM-395).

    매핑은 분기에 따라 걸러야 하는데 분기는 이 문장에서 알 수 없어, 이 동의 매핑을 모두 읽고
    분기가 정해진 뒤 파이썬에서 거른다(한 동의 매핑은 몇 줄이다).
    """
    grouped = (
        select(IngestRun.dataset, func.max(IngestRun.base_quarter).label("quarter"))
        .where(
            IngestRun.status == "succeeded",
            IngestRun.base_quarter.is_not(None),
            IngestRun.dataset.in_((STORE_STATS, SALES, POPULATION)),
        )
        .group_by(IngestRun.dataset)
        .subquery()
    )
    quarters = select(
        _json_rows(
            func.json_agg(
                func.json_build_object("dataset", grouped.c.dataset, "quarter", grouped.c.quarter)
            )
        )
    ).scalar_subquery()
    mappings = (
        select(
            _json_rows(
                func.json_agg(
                    func.json_build_object(
                        "source_code",
                        RegionCodeMapping.source_code,
                        "name",
                        StatRegion.name,
                        "relation",
                        RegionCodeMapping.relation,
                        "valid_from",
                        RegionCodeMapping.valid_from,
                        "valid_to",
                        RegionCodeMapping.valid_to,
                    )
                )
            )
        )
        .select_from(RegionCodeMapping)
        .join(StatRegion, StatRegion.source_code == RegionCodeMapping.source_code)
        .where(RegionCodeMapping.dong_code == dong_code)
        .scalar_subquery()
    )
    quarters_json, mappings_json = (await db.execute(select(quarters, mappings))).one()
    return {row["dataset"]: row["quarter"] for row in quarters_json}, mappings_json


async def _dong_values(
    db: AsyncSession,
    quarter: str,
    population_quarter: str | None,
    codes: list[str],
    categories: list[str],
):
    """점포 통계, 추정매출, 유동인구를 한 문장으로 읽는다(SCRUM-395)."""
    store_stats = select(
        _json_rows(
            func.json_agg(
                func.json_build_object(
                    "similar_store_count",
                    RegionStoreStat.similar_store_count,
                    "franchise_count",
                    RegionStoreStat.franchise_count,
                    "opened_count",
                    RegionStoreStat.opened_count,
                    "closed_count",
                    RegionStoreStat.closed_count,
                    "open_rate",
                    RegionStoreStat.open_rate,
                    "close_rate",
                    RegionStoreStat.close_rate,
                )
            )
        )
    ).where(
        RegionStoreStat.quarter == quarter,
        RegionStoreStat.source_code.in_(codes),
        RegionStoreStat.category_id.in_(categories),
    )
    sales = select(_json_rows(func.json_agg(RegionSale.raw_sales_amount))).where(
        RegionSale.quarter == quarter,
        RegionSale.source_code.in_(codes),
        RegionSale.category_id.in_(categories),
    )
    columns = [store_stats.scalar_subquery(), sales.scalar_subquery()]
    if population_quarter is not None:
        population = select(
            _json_rows(
                func.json_agg(
                    func.json_build_object(
                        "total",
                        RegionPopulation.total,
                        "by_time",
                        RegionPopulation.by_time,
                        "by_age",
                        RegionPopulation.by_age,
                    )
                )
            )
        ).where(
            RegionPopulation.quarter == population_quarter,
            RegionPopulation.source_code.in_(codes),
        )
        columns.append(population.scalar_subquery())
    row = (await db.execute(select(*columns))).one()
    return row[0], row[1], (row[2] if population_quarter is not None else [])


def _float(value) -> float | None:
    return None if value is None else float(value)


async def dong_stats(
    db: AsyncSession, dong_code: str, categories: list[str], *, population_suspended: bool
) -> DongStats | None:
    """A07 `dong_stats`. 현재 행정동을 매핑표로 상권 자료의 동에 연결해 계산한다.

    업종이 여러 개면 업종 전체의 점포·매출을 더하고 비율은 합계로 다시 계산한다.

    고를 분기가 없거나, 매핑이 없거나, 그 분기에 이 동의 자료가 전혀 없으면 None이다.
    나뉜 동(split)은 분동 전 통합 값을 그대로 준다.
    """
    try:
        latest, all_mappings = await _quarters_and_mappings(db, dong_code)
        quarters = choose_quarters(latest, population_suspended)
        if quarters is None:
            return None
        quarter = quarters.quarter
        mappings = sorted(
            (
                SimpleNamespace(**row)
                for row in all_mappings
                if row["valid_from"] <= quarter
                and (row["valid_to"] is None or row["valid_to"] >= quarter)
            ),
            key=lambda row: row.source_code,
        )
        if not mappings:
            return None
        codes = [row.source_code for row in mappings]

        store_rows, sales, population_rows = await _dong_values(
            db, quarter, quarters.population_quarter, codes, categories
        )
        store_stats = [
            StoreStatRow(
                similar_store_count=row["similar_store_count"],
                franchise_count=row["franchise_count"],
                opened_count=row["opened_count"],
                closed_count=row["closed_count"],
                open_rate=_float(row["open_rate"]),
                close_rate=_float(row["close_rate"]),
            )
            for row in store_rows
        ]
        population = [
            PopulationRow(total=row["total"], by_time=row["by_time"], by_age=row["by_age"])
            for row in population_rows
        ]
    except SQLAlchemyError:
        raise _database_error() from None

    if not (store_stats or sales or population):
        return None
    return DongStats(
        source_regions=[SourceRegion(code=row.source_code, name=row.name) for row in mappings],
        relation="merged" if len(mappings) > 1 else mappings[0].relation,
        quarter=quarter,
        population_quarter=quarters.population_quarter,
        population_reference_only=quarters.population_reference_only,
        **combine_dong_values(
            store_stats,
            sales,
            population,
            same_quarter=quarters.population_quarter == quarter,
        ),
    )


async def _radius_and_dong_stats(
    db: AsyncSession,
    lat: float,
    lng: float,
    radius: int,
    categories: list[str],
    dong_code: str,
    population_suspended: bool,
) -> tuple[RadiusStats, DongStats | None]:
    """반경 집계와 행정동 통계는 서로 독립이라 세션을 나눠 동시에 실행한다(SCRUM-358).

    한쪽이 실패하면 다른 쪽을 취소하고 그 오류를 그대로 올린다(오류 묶음으로 감싸지 않는다).
    """
    try:
        async with _side_session(db) as side, asyncio.TaskGroup() as group:
            radius_task = group.create_task(_radius_stats(db, lat, lng, radius, categories))
            dong_task = group.create_task(
                dong_stats(side, dong_code, categories, population_suspended=population_suspended)
            )
    except BaseExceptionGroup as failed:
        raise failed.exceptions[0] from None
    return radius_task.result(), dong_task.result()


async def _region_and_categories(
    db: AsyncSession, lat: float, lng: float, categories: list[str]
) -> tuple[FoundRegion, list[str]]:
    """서울 안 판정과 업종 확인은 서로 독립이라 세션을 나눠 동시에 실행한다(SCRUM-395).

    오류 우선순위는 그대로다. DB 오류가 먼저, 서울 밖(400)이 그다음, 업종 오류(422)가 마지막이다.
    그래서 둘의 결과(오류 포함)를 모두 받은 뒤 이 순서로 판단한다.
    """
    if not categories:
        # 비어 있으면 요청 업종이 없는 것이다. 업종 전체로 넓히지 않고 422로 막는다.
        if await find_region(db, lat, lng) is None:
            raise AppError(400, "out_of_service_area", "서비스 지역(서울) 밖입니다")
        raise AppError(422, "validation_error", "업종을 한 개 이상 보내야 합니다")

    async def checked_categories(session: AsyncSession) -> list[str]:
        try:
            return await requested_categories(session, categories)
        except SQLAlchemyError:
            raise _database_error() from None

    async with _side_session(db) as side:
        region, requested = await asyncio.gather(
            find_region(db, lat, lng), checked_categories(side), return_exceptions=True
        )
    if isinstance(region, BaseException):
        raise region
    if region is None:
        raise AppError(400, "out_of_service_area", "서비스 지역(서울) 밖입니다")
    if isinstance(requested, BaseException):
        raise requested
    return region, requested


async def get_area_summary(
    db: AsyncSession,
    lat: float,
    lng: float,
    radius: int,
    categories: list[str],
    *,
    logged_in: bool,
    population_suspended: bool | None = None,
) -> AreaSummaryResponse:
    """A07. 반경 값과 행정동 값을 단위별로 나눠 담는다.

    로그인 전에는 행정동 값을 계산하지 않는다. 업종이 여러 개면 선택한 업종 전체를 합산한다.
    """
    region, categories = await _region_and_categories(db, lat, lng, categories)
    area_region = AreaRegion(
        dong_code=region.dong_code, dong_name=region.dong_name, gu_name=region.gu_name
    )
    if not logged_in:
        return AreaSummaryResponse(
            region=area_region,
            radius_stats=await _radius_stats(db, lat, lng, radius, categories),
            dong_stats=None,
            missing=[],
            locked=["dong_stats"],
        )

    if population_suspended is None:
        population_suspended = settings.population_suspended
    radius_result, stats = await _radius_and_dong_stats(
        db, lat, lng, radius, categories, region.dong_code, population_suspended
    )
    return AreaSummaryResponse(
        region=area_region,
        radius_stats=radius_result,
        dong_stats=stats,
        missing=["dong_stats"] if stats is None else missing_dong_fields(stats),
        locked=[],
    )


# A42. 이 거리 밖이면 역을 보여 주지 않는다(2026-12-04 PM 합의, SCRUM-364).
NEAREST_STATION_MAX_M = 1000
# 원천이 노선마다 한 행이라 같은 이름으로 이 안에 있는 행을 한 역(환승역)으로 본다.
TRANSFER_RADIUS_M = 500


async def nearest_station(db: AsyncSession, lat: float, lng: float) -> NearestStationResponse:
    """A42. 기준 좌표와 가장 가까운 지하철역. 1,000m 안에 없거나 역 자료가 없으면 `station: null`.

    원천은 노선마다 한 행이라, 가장 가까운 행과 이름이 같고 500m 안에 있는 행의 노선을 모아
    환승역을 한 역으로 보여 준다. 역은 서울 전체에 수백 개뿐이라 geography 거리로 바로 고른다.
    """
    if await find_region(db, lat, lng) is None:
        raise AppError(400, "out_of_service_area", "서비스 지역(서울) 밖입니다")

    center = cast(_point(lat, lng), Geography())
    location = cast(SubwayStation.location, Geography())
    distance = func.ST_Distance(location, center)
    try:
        nearest = (
            await db.execute(
                select(SubwayStation.name, SubwayStation.location, distance.label("distance"))
                .where(func.ST_DWithin(location, center, NEAREST_STATION_MAX_M))
                .order_by(distance, SubwayStation.station_id)
                .limit(1)
            )
        ).first()
        if nearest is None:
            return NearestStationResponse(station=None)
        lines = (
            await db.scalars(
                select(SubwayStation.line)
                .where(
                    SubwayStation.name == nearest.name,
                    func.ST_DWithin(
                        location, cast(nearest.location, Geography()), TRANSFER_RADIUS_M
                    ),
                )
                .distinct()
                .order_by(SubwayStation.line)
            )
        ).all()
    except SQLAlchemyError:
        raise _database_error() from None

    meters = distance_meters(nearest.distance)
    return NearestStationResponse(
        station=NearestStation(
            name=nearest.name,
            lines=sorted(lines),  # DB 정렬 규칙(collation)과 상관없이 같은 순서로 준다
            distance_m=meters,
            walk_minutes=walk_minutes(meters),
        )
    )
