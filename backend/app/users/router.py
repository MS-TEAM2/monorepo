from fastapi import APIRouter, Response
from fastapi.responses import JSONResponse

from app.deps import CurrentUser, DbSession, TempStore
from app.errors import error_responses
from app.schemas import DELETING_RESPONSE, DeletingResponse
from app.users import service
from app.users.schemas import ConsentRequest, MeResponse

router = APIRouter(prefix="/users", tags=["users"])


@router.get(
    "/me",
    response_model=MeResponse,
    responses=error_responses(401, 429, 503),
    summary="내 정보 (A28)",
    description=(
        "`terms_agreed`는 사용자가 동의한 약관 버전이 서버의 현재 버전과 같을 때만 true다. "
        "false면 화면은 동의 화면(A34)을 보여 준다."
    ),
)
async def get_me(user: CurrentUser, db: DbSession) -> MeResponse:
    return await service.get_me(db, user.user_id)


@router.post(
    "/me/consent",
    response_model=MeResponse,
    responses=error_responses(401, 422, 429, 503),
    summary="약관 동의 (A34)",
    description=(
        "약관·개인정보 처리방침·만 14세 이상 확인에 동의한 뒤 부른다. 약관에 동의하지 않은 "
        "사용자도 부를 수 있다. `terms_version`이 서버의 현재 버전이 아니면 422 "
        "`terms_outdated`다. 이미 같은 버전에 동의했으면 아무것도 바꾸지 않는다. "
        "응답은 A28과 같다."
    ),
)
async def agree_terms(user: CurrentUser, db: DbSession, body: ConsentRequest) -> MeResponse:
    return await service.agree_terms(db, user.user_id, body.terms_version)


@router.delete(
    "/me",
    status_code=204,
    responses={
        **DELETING_RESPONSE,
        **error_responses(401, 429, 503),
    },
    summary="회원 탈퇴 (A30)",
    description=(
        "모든 토큰을 즉시 막고 A02의 자료와 사용자 정보를 삭제한다. 이후 같은 토큰은 401이다. "
        '바로 끝나면 204, 삭제가 남으면 202 `{"status": "deleting"}`이며 정리 작업이 '
        "재시도한다. 탈퇴 요청을 기록하지 못했을 때만 503이다."
    ),
)
async def delete_me(user: CurrentUser, db: DbSession, store: TempStore) -> Response:
    return _deleted(await service.delete_me(db, store, user.user_id))


@router.delete(
    "/me/data",
    status_code=204,
    responses={**DELETING_RESPONSE, **error_responses(401, 403, 429, 503)},
    summary="내 데이터 모두 삭제 (A02)",
    description=(
        "계정과 로그인은 유지한다. 자료 조회를 즉시 막고 처리 중인 분석을 취소한 뒤 원본·OCR "
        "보관분과 진단·계산·계약·저장한 자리를 지운다. 바로 끝나면 204, 삭제가 남으면 202 "
        '`{"status": "deleting"}`이며 정리 작업이 재시도한다. 삭제 요청을 기록하지 못했을 '
        "때만 503이다."
    ),
)
async def delete_my_data(user: CurrentUser, db: DbSession, store: TempStore) -> Response:
    return _deleted(await service.delete_my_data(db, store, user.user_id))


def _deleted(finished: bool) -> Response:
    """모두 지웠으면 204, 남았으면 202 `{"status": "deleting"}`."""
    # Response를 직접 돌려주면 CurrentUser가 붙인 헤더가 빠지므로 여기서 다시 붙인다.
    headers = {"Cache-Control": "no-store"}
    if finished:
        return Response(status_code=204, headers=headers)
    return JSONResponse(
        DeletingResponse(status="deleting").model_dump(), status_code=202, headers=headers
    )
