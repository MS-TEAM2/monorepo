from typing import Annotated

from fastapi import APIRouter, Path, Query, Response

from app.deps import DbSession, OptionalConsentedUser
from app.errors import error_responses
from app.explore import service
from app.explore.schemas import (
    AREA_SUMMARY_EXAMPLES,
    AreaSummaryResponse,
    CategoryListResponse,
    NearestStationResponse,
    Radius,
    RegionBoundaryResponse,
    RegionResolveResponse,
    StoreListResponse,
)

router = APIRouter(tags=["explore"])

# 정확한 좌표가 쿼리에 들어간다. 로그와 오류 응답에 남기지 않는다.
Latitude = Annotated[float, Query(ge=-90, le=90, description="중심 위도 (WGS84)")]
Longitude = Annotated[float, Query(ge=-180, le=180, description="중심 경도 (WGS84)")]


@router.get(
    "/categories",
    response_model=CategoryListResponse,
    responses=error_responses(429, 503),
    summary="업종 목록 (A03)",
)
async def list_categories(db: DbSession) -> CategoryListResponse:
    return await service.list_categories(db)


@router.get(
    "/regions/resolve",
    response_model=RegionResolveResponse,
    responses=error_responses(422, 429, 503),
    summary="좌표의 행정동 판정 (A04)",
    description="서울 밖이면 200과 `supported: false`이고 나머지 값은 null이다.",
)
async def resolve_region(lat: Latitude, lng: Longitude, db: DbSession) -> RegionResolveResponse:
    return await service.resolve_region(db, lat, lng)


# 인증 없는 공개 자료라 캐시를 허용한다. 경계 기준일이 바뀌는 날 최대 하루는 이전 경계가 보인다.
REGION_BOUNDARY_CACHE_CONTROL = "public, max-age=86400"


@router.get(
    "/regions/{dong_code}/boundary",
    response_model=RegionBoundaryResponse,
    responses={
        200: {
            "headers": {
                "Cache-Control": {
                    "description": f"`{REGION_BOUNDARY_CACHE_CONTROL}`. 하루 동안 캐시할 수 있다",
                    "schema": {"type": "string", "example": REGION_BOUNDARY_CACHE_CONTROL},
                }
            }
        },
        **error_responses(404, 422, 429, 503),
    },
    summary="행정동 경계 (A38)",
    description=(
        "로그인 없이 부른다. 현재 경계(`is_active`)의 행정동만 준다. 없거나 현재 경계가 아닌 "
        "`dong_code`는 404 `not_found`, 8자리 숫자가 아니면 422다. 경계는 화면에 그릴 수 있게 "
        "꼭짓점을 줄인 GeoJSON MultiPolygon이며 좌표는 `[경도, 위도]`다. `source`(CC BY 4.0 출처 "
        "표시 문구)와 `boundary_version`(경계 기준일)을 함께 준다. 응답은 하루 동안 캐시할 수 "
        "있어, 경계 기준일이 바뀌는 날 최대 하루는 이전 경계가 보일 수 있다."
    ),
)
async def get_region_boundary(
    dong_code: Annotated[str, Path(pattern=r"^\d{8}$", description="행정동 코드 8자리")],
    db: DbSession,
    response: Response,
) -> RegionBoundaryResponse:
    boundary = await service.get_region_boundary(db, dong_code)
    # 오류 응답에는 붙지 않도록 성공했을 때만 설정한다.
    response.headers["Cache-Control"] = REGION_BOUNDARY_CACHE_CONTROL
    return boundary


@router.get(
    "/stores",
    response_model=StoreListResponse,
    responses=error_responses(400, 404, 422, 429, 503),
    summary="주변 매장 조회 (A05)",
    description=(
        "영업 중이고 업종이 매핑됐으며 좌표가 있는 매장과, 최근 1년 안에 폐업한 같은 조건의 매장을 "
        "가까운 순(같으면 ID 순)으로 준다. 폐업은 5건 이상일 때만 items에 넣고 "
        "`closed_1y`는 5건 미만이면 `5건 미만`으로 표시한다. `opened_1y`는 같은 범위의 최근 1년 "
        "개업 수(인허가일 기준, 지금 폐업했어도 센다)이며 5건 미만 표시는 같다. "
        "폐업 매장(`status`가 `closed`)의 `name`은 두 번째 글자만 `O`로 가려서 준다. "
        "`dong_code`가 있으면 `radius`를 "
        "무시하고 그 행정동 경계 안을 조회한다. 중심이 서울 밖이면 400 `out_of_service_area`, "
        "없거나 현재 경계가 아닌 `dong_code`는 404 `not_found`, 결과가 없으면 200과 빈 배열이다."
    ),
)
async def list_stores(
    db: DbSession,
    lat: Latitude,
    lng: Longitude,
    radius: Annotated[Radius, Query(description="반경(m)")] = Radius.M500,
    category: Annotated[
        list[str] | None, Query(description="업종 ID. 여러 번 보낸다. 없으면 외식 9종 전체")
    ] = None,
    limit: Annotated[
        int, Query(ge=1, le=1000, description="이 API만 기본·최대 1000. 영업 중 매장에만 적용")
    ] = 1000,
    dong_code: Annotated[
        str | None,
        Query(
            pattern=r"^\d{8}$",
            description="행정동 코드. 있으면 radius 대신 그 행정동 경계 안을 조회한다",
        ),
    ] = None,
) -> StoreListResponse:
    return await service.list_stores(db, lat, lng, int(radius), category, limit, dong_code)


@router.get(
    "/stations/nearest",
    response_model=NearestStationResponse,
    responses=error_responses(400, 422, 429, 503),
    summary="가장 가까운 지하철역 (A42)",
    description=(
        "기준 좌표(매장 위치)와 가장 가까운 지하철역의 이름, 노선, 직선거리(m), "
        "도보 추정 분을 준다. "
        "`walk_minutes`는 ceil(distance_m ÷ 67)이며 최소 1이다(분당 67m로 본 추정치). "
        "1,000m 안에 역이 없거나 역 자료가 없으면 200과 `station: null`이다. "
        "중심이 서울 밖이면 400 `out_of_service_area`다."
    ),
)
async def nearest_station(db: DbSession, lat: Latitude, lng: Longitude) -> NearestStationResponse:
    return await service.nearest_station(db, lat, lng)


@router.get(
    "/areas/summary",
    response_model=AreaSummaryResponse,
    responses={
        200: {"content": {"application/json": {"examples": AREA_SUMMARY_EXAMPLES}}},
        **error_responses(400, 401, 422, 429, 503),
    },
    summary="상권 요약 (A07)",
    # 인증 선택: 토큰 없이(`{}`)도 부를 수 있음을 명세에 드러낸다.
    # FastAPI는 의존성에서 만든 HTTPBearer 항목 뒤에 이 목록을 이어 붙인다.
    openapi_extra={"security": [{}]},
    description=(
        '인증 선택. 로그인하지 않으면 `dong_stats`는 null, `locked`는 `["dong_stats"]`이고 '
        "`missing`에는 넣지 않는다. 로그인하면 `locked`는 빈 배열이다. "
        "약관에 동의하지 않은 사용자도 로그인하지 않은 것처럼 응답한다. "
        "없는 토큰·만료된 토큰·형식이 잘못된 토큰은 401, 중심이 서울 밖이면 "
        "400 `out_of_service_area`다. "
        "`category`를 여러 번 보내면 선택한 업종 전체를 합산해 계산한다. "
        "개업·폐업 수가 5건 미만이면 정확한 값을 주지 않는다."
    ),
)
async def get_area_summary(
    user: OptionalConsentedUser,
    db: DbSession,
    lat: Latitude,
    lng: Longitude,
    category: Annotated[list[str], Query(description="업종 ID. 1개 이상, 여러 번 보내면 합산한다")],
    radius: Annotated[Radius, Query(description="반경(m)")] = Radius.M500,
) -> AreaSummaryResponse:
    # 로그인하지 않았거나 약관에 동의하지 않은 사용자는 로그인 전과 같게 응답한다.
    return await service.get_area_summary(
        db, lat, lng, int(radius), category, logged_in=user is not None
    )
