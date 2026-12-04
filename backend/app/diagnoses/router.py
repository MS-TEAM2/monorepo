from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query, Response

from app.deps import ConsentedUser, DbSession
from app.diagnoses import service
from app.diagnoses.dependencies import SurvivalModelDep
from app.diagnoses.schemas import (
    DiagnosisCreateRequest,
    DiagnosisDetailResponse,
    DiagnosisListResponse,
    SimulationCreateRequest,
    SimulationResponse,
)
from app.errors import error_responses
from app.responses import deleted_response
from app.schemas import DELETING_RESPONSE, BulkDeleteRequest, BulkDeleteResponse

router = APIRouter(prefix="/diagnoses", tags=["diagnoses"])


@router.post(
    "",
    status_code=201,
    response_model=DiagnosisDetailResponse,
    responses=error_responses(400, 401, 403, 422, 429, 503),
    summary="진단 생성 (A09)",
    description="행정동은 서버가 좌표로 판정한다. 서울 밖이면 400 `out_of_service_area`다.",
)
async def create_diagnosis(
    user: ConsentedUser, db: DbSession, model: SurvivalModelDep, body: DiagnosisCreateRequest
) -> DiagnosisDetailResponse:
    return await service.create_diagnosis(db, user.user_id, body, model)


@router.get(
    "",
    response_model=DiagnosisListResponse,
    responses=error_responses(401, 403, 422, 429, 503),
    summary="진단 목록 (A10)",
    description="`created_at` 내림차순, 같으면 `id` 내림차순. 잘못된 커서는 422다.",
)
async def list_diagnoses(
    user: ConsentedUser,
    db: DbSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    cursor: Annotated[str | None, Query(description="이전 응답의 `next_cursor`")] = None,
) -> DiagnosisListResponse:
    return await service.list_diagnoses(db, user.user_id, limit, cursor)


@router.get(
    "/{diagnosis_id}",
    response_model=DiagnosisDetailResponse,
    responses=error_responses(401, 403, 404, 422, 429, 503),
    summary="진단 상세 (A11)",
    description="다른 사용자의 진단이나 삭제 요청했거나 만료된 진단은 404다.",
)
async def get_diagnosis(
    user: ConsentedUser, db: DbSession, diagnosis_id: UUID
) -> DiagnosisDetailResponse:
    return await service.get_diagnosis(db, user.user_id, diagnosis_id)


@router.post(
    "/{diagnosis_id}/simulations",
    status_code=201,
    response_model=SimulationResponse,
    responses=error_responses(401, 403, 404, 422, 429, 503),
    summary="손익 다시 계산 (A13)",
    description=(
        "`overrides`는 보낸 비용만 진단 입력에 덮어쓰고, `exit`가 있으면 예상 손실도 계산한다. "
        "둘 다 없으면 422다. 생존확률은 다시 계산하지 않는다. 결과의 `source`는 user다. "
        "다른 사용자의 진단이나 삭제 요청했거나 만료된 진단은 404다."
    ),
)
async def create_simulation(
    user: ConsentedUser, db: DbSession, diagnosis_id: UUID, body: SimulationCreateRequest
) -> SimulationResponse:
    return await service.create_user_simulation(db, user.user_id, diagnosis_id, body)


@router.post(
    "/bulk-delete",
    response_model=BulkDeleteResponse,
    responses=error_responses(401, 403, 422, 429, 503),
    summary="진단 선택 삭제 (A39)",
    description=(
        "고른 진단을 한 번에 지운다(1–50개, 중복은 한 번만). 삭제 방식은 A12와 같다. 다른 "
        "사용자의 진단이나 이미 지웠거나 만료된 진단은 오류가 아니라 `not_found_ids`에 넣는다. "
        "`deleting_ids`는 정리 작업이 이어서 지울 것이고 이후 조회는 404다."
    ),
)
async def bulk_delete_diagnoses(
    user: ConsentedUser, db: DbSession, body: BulkDeleteRequest
) -> BulkDeleteResponse:
    return await service.delete_diagnoses(db, user.user_id, body.ids)


@router.delete(
    "/{diagnosis_id}",
    status_code=204,
    responses={**DELETING_RESPONSE, **error_responses(401, 403, 404, 422, 429, 503)},
    summary="진단 삭제 (A12)",
    description=(
        "즉시 조회를 막고 진단과 계산(이 진단에 연결된 계약으로 만든 계산 포함)을 지운다. "
        "연결된 계약은 지우지 않고 연결만 푼다(`diagnosis_id` null). 계약은 A19나 계약 만료로 "
        "지운다. 바로 끝나면 204, 남으면 202이고 이후 조회는 404다. 다른 사용자의 진단이나 "
        "이미 삭제 요청했거나 만료된 진단은 404다."
    ),
)
async def delete_diagnosis(user: ConsentedUser, db: DbSession, diagnosis_id: UUID) -> Response:
    return deleted_response(await service.delete_diagnosis(db, user.user_id, diagnosis_id))
