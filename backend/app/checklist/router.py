from fastapi import APIRouter, Response

from app.checklist import service
from app.checklist.schemas import ChecklistRecordRequest, ChecklistRecordResponse
from app.deps import ConsentedUser, DbSession
from app.errors import error_responses

router = APIRouter(prefix="/checklist-record", tags=["checklist"])


@router.get(
    "",
    response_model=ChecklistRecordResponse,
    responses=error_responses(401, 403, 429, 503),
    summary="내 체크리스트 기록 (A35)",
    description=(
        "로그인한 사용자의 체크리스트 기록을 돌려준다. 저장한 기록이 없으면 404가 아니라 200과 "
        "`record: null`이다."
    ),
)
async def get_checklist_record(user: ConsentedUser, db: DbSession) -> ChecklistRecordResponse:
    return await service.get_record(db, user.user_id)


@router.put(
    "",
    response_model=ChecklistRecordResponse,
    responses=error_responses(401, 403, 422, 429, 503),
    summary="체크리스트 기록 저장 (A36)",
    description=(
        "기록을 통째로 저장한다. 없으면 만들고 있으면 바꾼다. 다른 업종을 보내면 이전 기록은 "
        "새 기록으로 대체된다. `conditions`와 `done`의 중복은 제거하고 `done`은 정렬해 저장한다. "
        "같은 값을 다시 보내도 오류가 아니다. 업종이 없거나 형식이 틀리면 422 `validation_error`다."
    ),
)
async def put_checklist_record(
    user: ConsentedUser, db: DbSession, body: ChecklistRecordRequest
) -> ChecklistRecordResponse:
    return await service.put_record(db, user.user_id, body)


@router.delete(
    "",
    status_code=204,
    responses=error_responses(401, 403, 429, 503),
    summary="체크리스트 기록 삭제 (A37)",
    description="내 기록을 지운다. 기록이 없어도 204다.",
)
async def delete_checklist_record(user: ConsentedUser, db: DbSession) -> Response:
    await service.delete_record(db, user.user_id)
    # Response를 직접 돌려주면 CurrentUser가 붙인 헤더가 빠지므로 다시 붙인다.
    return Response(status_code=204, headers={"Cache-Control": "no-store"})
