from contextlib import aclosing, asynccontextmanager
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from app.contracts import service
from app.contracts.calculations import MAX_FILE_BYTES
from app.contracts.dependencies import ContractAnalyzerDep
from app.contracts.schemas import (
    ContractAcceptedResponse,
    ContractApplication,
    ContractApplyRequest,
    ContractClauseCreateRequest,
    ContractDetailResponse,
    ContractDiagnosisLinkRequest,
    ContractListResponse,
    ContractManualCreateRequest,
    ContractTermsUpdateRequest,
    ContractUploadForm,
)
from app.deps import ConsentedUser, DbSession, TempStore
from app.errors import AppError, error_responses
from app.responses import deleted_response
from app.schemas import DELETING_RESPONSE, BulkDeleteRequest, BulkDeleteResponse

router = APIRouter(prefix="/contracts", tags=["contracts"])

MAX_FORM_FILES = 100
MAX_FORM_FIELDS = 10
MAX_TOTAL_FILE_BYTES = 2 * MAX_FILE_BYTES
MAX_MULTIPART_OVERHEAD_BYTES = 64 * 1024


class _UploadTooLarge(MultiPartException):
    pass


class _LimitedMultiPartParser(MultiPartParser):
    """파일 데이터가 제한을 넘는 순간 multipart 스트림 처리를 중단한다."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._total_file_bytes = 0

    def on_part_begin(self) -> None:
        super().on_part_begin()
        self._current_file_size = 0

    def on_part_data(self, data: bytes, start: int, end: int) -> None:
        if self._current_part.file is not None:
            size = end - start
            self._current_file_size += size
            self._total_file_bytes += size
            if (
                self._current_file_size > MAX_FILE_BYTES
                or self._total_file_bytes > MAX_TOTAL_FILE_BYTES
            ):
                # MultiPartParser가 이 예외를 받으면 이미 만든 임시 파일을 닫는다.
                raise _UploadTooLarge("uploaded file exceeds size limit")
        super().on_part_data(data, start, end)


@asynccontextmanager
async def _limited_form(request: Request):
    content_length = request.headers.get("content-length")
    if content_length is not None:
        try:
            if int(content_length) > MAX_TOTAL_FILE_BYTES + MAX_MULTIPART_OVERHEAD_BYTES:
                raise _file_too_large()
        except ValueError:
            pass

    if not request.headers.get("content-type", "").lower().startswith("multipart/form-data"):
        async with request.form(max_files=MAX_FORM_FILES, max_fields=MAX_FORM_FIELDS) as form:
            yield form
        return

    stream = request.stream()
    try:
        async with aclosing(stream):
            parser = _LimitedMultiPartParser(
                request.headers,
                stream,
                max_files=MAX_FORM_FILES,
                max_fields=MAX_FORM_FIELDS,
            )
            form = await parser.parse()
    except _UploadTooLarge:
        raise _file_too_large() from None
    except MultiPartException as error:
        raise AppError(400, "bad_request", error.message) from None
    try:
        yield form
    finally:
        await form.close()


def _file_too_large() -> AppError:
    status, detail = service.FILE_ERRORS["file_too_large"]
    return AppError(status, "file_too_large", detail)


# FastAPI의 File·Form으로 선언하면 명세가 별도 Body 모델로 바뀌므로, 본문은 라우트에서 직접 읽고
# 명세에는 아래 형식을 그대로 적는다.
UPLOAD_BODY = {
    "required": True,
    "content": {
        "multipart/form-data": {
            "schema": {
                "type": "object",
                "required": ["files", "consent_version", "consented"],
                "properties": {
                    "files": {
                        "type": "array",
                        "minItems": 1,
                        "items": {"type": "string", "format": "binary"},
                        "description": (
                            "JPG·PNG·PDF, 파일당 10MB, 합계 20MB, 최대 10쪽. "
                            "여러 번 보내며 보낸 순서가 쪽 순서다"
                        ),
                    },
                    "consent_version": {"type": "string", "description": "동의한 문구 버전"},
                    "consented": {"type": "boolean", "description": "true여야 한다"},
                    "diagnosis_id": {
                        "type": "string",
                        "format": "uuid",
                        "description": (
                            "선택. 진단 결과에서 올리면 그 진단 ID. 없으면 진단 연결 없이 만든다"
                        ),
                    },
                },
            }
        }
    },
}


@router.post(
    "",
    status_code=202,
    response_model=ContractAcceptedResponse,
    responses=error_responses(401, 403, 404, 409, 413, 415, 422, 429, 503),
    summary="계약서 업로드 (A15)",
    description=(
        "파일 확장자가 아니라 실제 형식을 검사하고 이미지 1장은 1쪽으로 센다. "
        "크기 초과는 413 `file_too_large`, 형식 오류는 415 `unsupported_file`이다. "
        "10쪽 초과는 422 `too_many_pages`, 암호 PDF는 422 `encrypted_file`, "
        "동의가 없거나 허용하지 않는 동의 버전은 422 `consent_required`다. "
        "`diagnosis_id`를 보내면 만든 계약을 그 진단에 연결한다. 다른 사용자의 진단, "
        "만료·삭제 요청한 진단이면 404다. 사용자당 처리 중인 계약은 1개이며, "
        "이미 있으면 409 `contract_processing`이다. 실패·확인한 계약이 있어도 새로 올릴 수 있다."
    ),
    openapi_extra={"requestBody": UPLOAD_BODY},
)
async def create_contract(
    user: ConsentedUser,
    request: Request,
    db: DbSession,
    store: TempStore,
    analyzer: ContractAnalyzerDep,
) -> ContractAcceptedResponse:
    # 파일 수가 많으면 쪽수 검사에서 막히지만, 그 전에 본문을 끝없이 받지 않도록 상한을 둔다.
    async with _limited_form(request) as form:
        uploads = form.getlist("files")
        try:
            fields = ContractUploadForm.model_validate(
                {
                    key: form.get(key)
                    for key in ("consent_version", "consented", "diagnosis_id")
                    if form.get(key) not in (None, "")
                }
            )
        except ValidationError as error:
            raise RequestValidationError(error.errors()) from None
        if not uploads or not all(isinstance(item, UploadFile) for item in uploads):
            raise RequestValidationError(
                [{"type": "missing", "loc": ("body", "files"), "msg": "파일을 올려 주세요"}]
            )
        service.check_file_count(len(uploads))
        files = [await item.read() for item in uploads]
    return await service.create_contract(
        db,
        store,
        analyzer,
        user.user_id,
        files,
        consent_version=fields.consent_version,
        consented=fields.consented,
        diagnosis_id=fields.diagnosis_id,
    )


@router.post(
    "/manual",
    status_code=201,
    response_model=ContractDetailResponse,
    responses=error_responses(401, 403, 404, 422, 429, 503),
    summary="계약서 직접 작성 (A41)",
    description=(
        "파일 없이 입력한 조건으로 확인을 마친(confirmed) 계약을 만들고 A16과 같은 형식으로 준다. "
        "조건 형식과 검사는 A17과 같다. 조건 키에 맞지 않는 값은 422 `invalid_term`이고 "
        "`start_date`는 `end_date`보다 빨라야 하며 월세는 1 이상이다. `monthly_rent`, "
        "`start_date`, `end_date`가 없으면 422 `terms_incomplete`다. 같은 키를 두 번 보내면 "
        "422다. 오류가 있으면 아무것도 저장하지 않는다. `diagnosis_id`를 보내면 그 진단에 "
        "연결하고, 다른 사용자의 진단, 만료·삭제 요청한 진단이면 404다. 계약서를 분석하지 "
        "않으므로 동의를 받지 않고 처리 중 계약이 있어도 만들 수 있다. 응답의 `source`는 "
        "manual이고 `findings`는 빈 배열, `law_check`·`judgments`는 null이다. 보관 기간(30일), "
        "목록(A32), 수정(A17), 반영(A18), 삭제(A19·A40)는 업로드 계약과 같다."
    ),
)
async def create_manual_contract(
    user: ConsentedUser, db: DbSession, body: ContractManualCreateRequest
) -> ContractDetailResponse:
    return await service.create_manual_contract(db, user.user_id, body)


@router.get(
    "",
    response_model=ContractListResponse,
    responses=error_responses(401, 403, 422, 429, 503),
    summary="계약 목록 (A32)",
    description=(
        "내 계약을 진단 연결 여부와 관계없이 준다. 취소 중이거나 만료된 계약은 뺀다. "
        "`created_at` 내림차순, 같으면 `id` 내림차순. 잘못된 커서는 422다."
    ),
)
async def list_contracts(
    user: ConsentedUser,
    db: DbSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    cursor: Annotated[str | None, Query(description="이전 응답의 `next_cursor`")] = None,
) -> ContractListResponse:
    return await service.list_contracts(db, user.user_id, limit, cursor)


@router.get(
    "/{contract_id}",
    response_model=ContractDetailResponse,
    responses=error_responses(401, 403, 404, 422, 429, 503),
    summary="계약서 분석 상태와 결과 (A16)",
    description=(
        "처리 중에는 2초 간격으로 조회하고 오래 걸리면 간격을 늘린다. "
        "다른 사용자의 계약과 취소 중인 계약은 404다."
    ),
)
async def get_contract(
    user: ConsentedUser, db: DbSession, contract_id: UUID
) -> ContractDetailResponse:
    return await service.get_contract(db, user.user_id, contract_id)


@router.patch(
    "/{contract_id}/terms",
    response_model=ContractDetailResponse,
    responses=error_responses(401, 403, 404, 409, 422, 429, 503),
    summary="계약 조건 확인·수정 (A17)",
    description=(
        "조건 키에 맞지 않는 값은 422 `invalid_term`이다. `start_date`는 `end_date`보다 "
        "빨라야 하고 월세는 1 이상이다. `complete`가 true면 `monthly_rent`, `start_date`, "
        "`end_date` 확인이 필수이며 빠지면 422 `terms_incomplete`다. 오류가 있으면 아무것도 "
        "저장하지 않는다. true면 confirmed, false면 needs_review가 된다. "
        "confirmed 상태에서 부르면 그 계약으로 만든 계산을 지우고 `application`은 null이 된다. "
        "처리 중이면 409 `contract_processing`, 실패한 계약이면 409 `contract_failed`다."
    ),
)
async def update_terms(
    user: ConsentedUser, db: DbSession, contract_id: UUID, body: ContractTermsUpdateRequest
) -> ContractDetailResponse:
    return await service.update_terms(db, user.user_id, contract_id, body)


@router.patch(
    "/{contract_id}/diagnosis",
    response_model=ContractDetailResponse,
    responses=error_responses(401, 403, 404, 409, 422, 429, 503),
    summary="계약 진단 연결·변경·해제 (A33)",
    description=(
        "진단을 연결하거나 바꾼다. `diagnosis_id`가 null이면 연결을 풀고 "
        "`same_place_confirmed`는 보지 않는다. 연결할 때 `same_place_confirmed`가 true가 "
        "아니면 422 `same_place_unconfirmed`다. 계약서 주소는 마스킹으로 지워지므로 서버는 "
        "같은 자리인지 확인하지 않는다. 다른 사용자의 계약과 취소 중인 계약, 다른 사용자의 "
        "진단, 만료·삭제 요청한 진단은 404다. 처리 중이면 409 `contract_processing`, 실패한 "
        "계약이면 409 `contract_failed`다. 업종이 달라도 연결한다. 연결·변경·해제하면 이 "
        "계약으로 만든 계산을 지우고 `application`은 null이 된다. 지금과 같은 진단을 보내면 "
        "아무것도 바꾸지 않는다."
    ),
)
async def link_diagnosis(
    user: ConsentedUser, db: DbSession, contract_id: UUID, body: ContractDiagnosisLinkRequest
) -> ContractDetailResponse:
    return await service.link_diagnosis(db, user.user_id, contract_id, body)


@router.post(
    "/{contract_id}/clauses",
    status_code=201,
    response_model=ContractDetailResponse,
    responses=error_responses(401, 403, 404, 409, 422, 429, 503),
    summary="읽지 못한 특약 직접 추가 (A47)",
    description=(
        "계약서에 있는데 특약 목록에 없는 특약을 사용자가 적어 `judgments.items`에 더한다. "
        "자동 분석을 하지 않고 외부 서비스로 보내지 않으며, 더한 항목은 `source`가 `user`, "
        "`verdict`가 `check`이고 이유·확인할 내용·질문은 고정 문구다. 항목은 목록 맨 뒤에 붙는다. "
        "`text`는 1–500자, `page_no`는 선택이며 올린 계약서의 쪽 수를 넘으면 422다. "
        "처리 중이면 409 `contract_processing`, 실패한 계약이면 409 `contract_failed`, "
        "직접 작성했거나 판정을 실행하지 않아 특약 목록이 없는 계약이면 409 "
        "`judgments_unavailable`, 20개를 넘기면 409 `clause_limit`이다. "
        "다른 사용자의 계약과 취소 중인 계약은 404다. 응답은 A16과 같다."
    ),
)
async def add_clause(
    user: ConsentedUser, db: DbSession, contract_id: UUID, body: ContractClauseCreateRequest
) -> ContractDetailResponse:
    return await service.add_clause(db, user.user_id, contract_id, body)


@router.delete(
    "/{contract_id}/clauses/{clause_id}",
    response_model=ContractDetailResponse,
    responses=error_responses(401, 403, 404, 409, 422, 429, 503),
    summary="직접 추가한 특약 삭제 (A48)",
    description=(
        "A47로 직접 추가한 특약을 지운다. 계약서에서 읽은 특약이거나 없는 특약이면 404다. "
        "처리 중·실패·특약 목록이 없는 계약의 오류는 A47과 같다. 응답은 A16과 같다."
    ),
)
async def delete_clause(
    user: ConsentedUser, db: DbSession, contract_id: UUID, clause_id: UUID
) -> ContractDetailResponse:
    return await service.delete_clause(db, user.user_id, contract_id, clause_id)


@router.post(
    "/{contract_id}/apply",
    status_code=201,
    response_model=ContractApplication,
    responses=error_responses(401, 403, 404, 409, 422, 429, 503),
    summary="계약 조건 손익 반영 (A18)",
    description=(
        "확인을 마친(confirmed) 계약의 조건을 연결된 진단 입력에 반영해 전후 손익과 "
        "예상 손실을 계산한다. confirmed가 아니면 409 `contract_not_confirmed`, 실패한 계약은 "
        "409 `contract_failed`, 진단에 연결되지 않았으면 409 `contract_not_linked`다. "
        "확인값이 없는 조건은 진단 입력을 유지하고, 확인한 위약금은 예상 손실에, 인상률은 "
        "2년차 월세부터 반영한다. `exit`는 직접 입력한 값이 계약값보다 우선하며, before에는 "
        "직접 입력한 종료 값만, after에는 확인한 계약값도 적용한다. 여러 번 부르면 계산을 "
        "새로 만들고 A16에는 가장 최근 것만 준다. 생존확률은 다시 계산하지 않는다. "
        "다른 사용자의 계약과 취소 중인 계약은 404다."
    ),
)
async def apply_contract(
    user: ConsentedUser, db: DbSession, contract_id: UUID, body: ContractApplyRequest
) -> ContractApplication:
    return await service.apply_contract(db, user.user_id, contract_id, body)


@router.post(
    "/bulk-delete",
    response_model=BulkDeleteResponse,
    responses=error_responses(401, 403, 422, 429, 503),
    summary="계약 선택 삭제 (A40)",
    description=(
        "고른 계약을 한 번에 지운다(1–50개, 중복은 한 번만). 삭제 방식은 A19와 같아 처리 중이면 "
        "취소하고 원본·OCR 보관분과 기록을 지운다. 연결된 진단은 지우지 않는다. 다른 사용자의 "
        "계약이나 이미 지웠거나 만료된 계약은 오류가 아니라 `not_found_ids`에 넣는다. "
        "`deleting_ids`는 정리 작업이 이어서 지울 것이고 이후 조회는 404다."
    ),
)
async def bulk_delete_contracts(
    user: ConsentedUser, db: DbSession, store: TempStore, body: BulkDeleteRequest
) -> BulkDeleteResponse:
    return await service.delete_contracts(db, store, user.user_id, body.ids)


@router.delete(
    "/{contract_id}",
    status_code=204,
    responses={**DELETING_RESPONSE, **error_responses(401, 403, 404, 422, 429, 503)},
    summary="계약 삭제 (A19)",
    description=(
        "처리 중이면 취소하고, 원본·OCR 보관분을 지운 뒤 조건·근거·위험 결과와 이 계약으로 만든 "
        "계산을 삭제한다. 연결된 진단은 지우지 않는다. 바로 끝나면 204, 남으면 202이고 요청 후 "
        "조회는 404다. 다른 사용자의 계약과 이미 삭제 중인 계약은 404다."
    ),
)
async def delete_contract(
    user: ConsentedUser, db: DbSession, store: TempStore, contract_id: UUID
) -> Response:
    return deleted_response(await service.delete_contract(db, store, user.user_id, contract_id))
