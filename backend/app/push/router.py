from fastapi import APIRouter, Response

from app.deps import ConsentedUser, DbSession
from app.errors import error_responses
from app.push import service
from app.push.schemas import (
    PushDeviceDeleteRequest,
    PushDeviceRequest,
    PushSettingsRequest,
    PushSettingsResponse,
)

router = APIRouter(tags=["push"])

NO_STORE = {"Cache-Control": "no-store"}


@router.put(
    "/push-devices",
    status_code=204,
    responses=error_responses(401, 403, 422, 429, 503),
    summary="푸시 기기 등록 (A43)",
    description=(
        "iPhone 앱이 받은 Expo 푸시 토큰을 내 기기로 등록한다. 이미 등록된 토큰이면 소유 사용자를 "
        "지금 사용자로 바꾼다. `platform`은 `ios`만 받는다. Android는 푸시를 쓰지 않는다."
    ),
)
async def register_push_device(
    user: ConsentedUser, db: DbSession, body: PushDeviceRequest
) -> Response:
    await service.register_device(db, user.user_id, body.expo_push_token, body.platform)
    # Response를 직접 돌려주면 CurrentUser가 붙인 헤더가 빠지므로 다시 붙인다.
    return Response(status_code=204, headers=NO_STORE)


@router.delete(
    "/push-devices",
    status_code=204,
    responses=error_responses(401, 403, 422, 429, 503),
    summary="푸시 기기 해제 (A44)",
    description=(
        "내 토큰을 지운다. 로그아웃하기 전에 부른다. 없는 토큰이나 다른 사용자의 토큰이어도 204다."
    ),
)
async def unregister_push_device(
    user: ConsentedUser, db: DbSession, body: PushDeviceDeleteRequest
) -> Response:
    await service.unregister_device(db, user.user_id, body.expo_push_token)
    return Response(status_code=204, headers=NO_STORE)


@router.get(
    "/push-settings",
    response_model=PushSettingsResponse,
    responses=error_responses(401, 403, 429, 503),
    summary="푸시 설정 조회 (A45)",
    description="푸시를 받을 iPhone이 등록돼 있는지와 정기 알림을 받는지 돌려준다.",
)
async def get_push_settings(user: ConsentedUser, db: DbSession) -> PushSettingsResponse:
    return await service.get_settings(db, user.user_id)


@router.patch(
    "/push-settings",
    response_model=PushSettingsResponse,
    responses=error_responses(401, 403, 404, 422, 429, 503),
    summary="정기 알림 켜기·끄기 (A46)",
    description=(
        "내 모든 기기의 정기 알림을 켜거나 끈다. 계약서 분석 알림은 이 설정과 상관없이 온다. "
        "등록한 기기가 없으면 404다."
    ),
)
async def set_push_settings(
    user: ConsentedUser, db: DbSession, body: PushSettingsRequest
) -> PushSettingsResponse:
    return await service.set_hourly_reminder(db, user.user_id, body.hourly_reminder)
