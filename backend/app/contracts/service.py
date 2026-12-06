"""계약서 업무 규칙. A16 조회, A17 조건 확인(SCRUM-143), A18 조건 반영(SCRUM-152)을 구현했다.

A41 직접 작성은 SCRUM-340에서 구현했다.

A15 업로드는 SCRUM-142, 분석 작업은 SCRUM-226, A32 목록과 A33 진단 연결은 SCRUM-195에서 구현했다.
A19 삭제는 SCRUM-157에서, 멈춘 분석 처리와 남은 원본·OCR 보관분 정리는 SCRUM-144에서 구현했다.
"""

import asyncio
import logging
import re
import uuid
from collections.abc import AsyncIterator, Callable, Mapping
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Protocol

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, ValidationError
from sqlalchemy import and_, delete, exists, func, null, or_, select, tuple_, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from ai_core.contract.clause_judge import Judgments
from ai_core.contract.extract import LlmClient, Term
from ai_core.contract.law_review import AdditionalCheck, LawServices
from ai_core.contract.ocr import OcrClient
from ai_core.contract.pii_detect import PiiDetector
from ai_core.contract.risk import Finding
from ai_core.predict import ContractAnalysis, analyze_contract
from app.config import settings
from app.contracts import models
from app.contracts.calculations import MAX_PAGES, FileProblem, InspectedFile, inspect_files
from app.contracts.schemas import (
    ContractAcceptedResponse,
    ContractAdditionalCheck,
    ContractApplication,
    ContractApplyExit,
    ContractApplyRequest,
    ContractClauseCreateRequest,
    ContractDetailResponse,
    ContractDiagnosisLinkRequest,
    ContractExit,
    ContractFinding,
    ContractJudgment,
    ContractJudgments,
    ContractLaw,
    ContractLawCheck,
    ContractLawCitation,
    ContractListDiagnosis,
    ContractListItem,
    ContractListResponse,
    ContractManualCreateRequest,
    ContractProfitSnapshot,
    ContractTerm,
    ContractTermChange,
    ContractTermsUpdateRequest,
)
from app.db import side_session
from app.diagnoses.calculations import (
    ContractExitTerms,
    ExitInput,
    ProfitInput,
    calculate_profit,
    estimate_loss,
    supply_rent,
)
from app.diagnoses.models import Diagnosis, Simulation
from app.diagnoses.service import decode_cursor, encode_cursor
from app.errors import AppError
from app.schemas import BulkDeleteResponse, unique_ids
from app.storage import TempFileStore

logger = logging.getLogger(__name__)

NOTICE = "법률 자문이 아닌 검토 보조입니다"
# 응답의 조건 순서. 테이블 정의서의 조건 키 표와 같다.
TERM_KEYS = (
    "deposit",
    "monthly_rent",
    "management_fee",
    "rent_vat_included",
    "start_date",
    "end_date",
    "annual_increase_rate",
    "early_termination",
    "restoration",
)
# `complete: true`로 확인을 마치려면 확인해 둬야 하는 조건
REQUIRED_TERMS = ("monthly_rent", "start_date", "end_date")
ANALYZED = ("needs_review", "confirmed")
# 상한 100억 원은 JS 안전 정수 범위를 지키기 위한 값이다(A09와 같다).
MAX_AMOUNT = 10_000_000_000
DATE_TEXT = re.compile(r"\d{4}-\d{2}-\d{2}")


def _database_error() -> AppError:
    # 원래 예외에는 접속 정보나 쿼리 값이 섞일 수 있어 연결을 끊는다.
    return AppError(503, "service_unavailable", "데이터베이스를 사용할 수 없습니다")


def _not_found() -> AppError:
    return AppError(404, "not_found", "계약을 찾을 수 없습니다")


def _invalid_term(key: str) -> AppError:
    # 계약서 내용이 섞일 수 있어 값은 돌려주지 않는다.
    return AppError(422, "invalid_term", f"{key} 값의 형식이 올바르지 않습니다")


# 업로드 (A15)

CONTRACT_DAYS = 30
FILE_ERRORS = {
    "file_too_large": (413, "파일당 10MB, 합계 20MB까지 올릴 수 있습니다"),
    "unsupported_file": (415, "JPG·PNG·PDF 파일만 올릴 수 있습니다"),
    "too_many_pages": (422, "계약서는 10쪽까지 올릴 수 있습니다"),
    "encrypted_file": (422, "암호가 걸린 PDF는 올릴 수 없습니다"),
}
PROCESSING_INDEX = "ix_contracts_processing"


def _consent_required() -> AppError:
    return AppError(422, "consent_required", "계약서 처리 방식에 동의해야 올릴 수 있습니다")


def _processing() -> AppError:
    return AppError(409, "contract_processing", "분석 중인 계약서가 있습니다")


def check_file_count(count: int) -> None:
    """이미지 1장도 1쪽이므로 파일이 10개를 넘으면 쪽수를 세지 않아도 422 too_many_pages다."""
    if count > MAX_PAGES:
        status, detail = FILE_ERRORS["too_many_pages"]
        raise AppError(status, "too_many_pages", detail)


def check_consent(consent_version: str | None, consented: bool) -> None:
    """동의하지 않았거나 서버가 허용하지 않는 문구 버전이면 422 consent_required."""
    if not consented or consent_version not in settings.contract_consent_versions:
        raise _consent_required()


def analysis_configured() -> bool:
    """OCR·개인정보 탐지·조항 분석 서비스 주소가 모두 있어야 분석할 수 있다."""
    return all(
        (
            settings.azure_docintel_endpoint,
            settings.azure_language_endpoint,
            settings.azure_openai_endpoint,
            settings.azure_openai_deployment,
        )
    )


def law_search_configured() -> bool:
    """법령 검색 설정이 모두 있어야 R01–R08 밖 조항을 확인한다."""
    return all(
        (
            settings.azure_search_endpoint,
            settings.azure_search_index,
            settings.azure_openai_embedding_deployment,
        )
    )


async def _inspect(files: list[bytes]) -> list[InspectedFile]:
    try:
        # PDF 해석은 CPU를 쓰므로 이벤트 루프 밖에서 한다.
        return await asyncio.to_thread(inspect_files, files)
    except FileProblem as problem:
        status, detail = FILE_ERRORS[problem.code]
        raise AppError(status, problem.code, detail) from None


async def _check_diagnosis(db: AsyncSession, user_id: uuid.UUID, diagnosis_id: uuid.UUID) -> None:
    """연결할 진단은 본인 소유 + 삭제 요청 없음 + 만료 전이어야 한다. 아니면 404."""
    found = await db.scalar(
        select(Diagnosis.id).where(
            Diagnosis.id == diagnosis_id,
            Diagnosis.user_id == user_id,
            Diagnosis.deletion_requested_at.is_(None),
            Diagnosis.expires_at > func.now(),
        )
    )
    if found is None:
        raise AppError(404, "not_found", "진단을 찾을 수 없습니다")


def _is_processing_conflict(error: IntegrityError) -> bool:
    diag = getattr(error.orig, "diag", None)
    return getattr(diag, "constraint_name", None) == PROCESSING_INDEX


async def _abandon_upload(
    db: AsyncSession, store: TempFileStore, contract_id: uuid.UUID, keys: list[str]
) -> None:
    """원본을 다 올리지 못했다. 올린 원본을 지우고 계약을 실패로 둔다.

    지우지 못한 원본은 `blob_key`가 남아 정리 작업(`purge_failed_originals`)이 다시 지운다.
    """
    deleted = []
    for key in keys:
        try:
            await store.delete(key)
            deleted.append(key)
        except Exception as error:
            logger.error("업로드 취소 중 원본 삭제 실패 error=%s", type(error).__name__)
    now = datetime.now(UTC)
    try:
        if deleted:
            await db.execute(
                update(models.ContractFile)
                .where(
                    models.ContractFile.contract_id == contract_id,
                    models.ContractFile.blob_key.in_(deleted),
                )
                .values(blob_key=None, blob_deleted_at=now)
            )
        await db.execute(
            update(models.Contract)
            .where(models.Contract.id == contract_id, models.Contract.status == "processing")
            .values(
                status="failed",
                step=None,
                error_code="service_unavailable",
                updated_at=now,
                original_deleted_at=now if len(deleted) == len(keys) else None,
            )
        )
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        logger.error("업로드 취소 상태 저장 실패")


class AnalysisStarter(Protocol):
    """`dependencies.ContractAnalyzer`. 분석 작업을 요청과 따로 시작한다."""

    def start(self, contract_id: uuid.UUID, files: list["AnalysisFile"]) -> None: ...


async def create_contract(
    db: AsyncSession,
    store: TempFileStore,
    analyzer: AnalysisStarter | None,
    user_id: uuid.UUID,
    files: list[bytes],
    consent_version: str | None,
    consented: bool,
    diagnosis_id: uuid.UUID | None,
) -> ContractAcceptedResponse:
    """A15. 검사를 모두 통과하면 계약과 파일 행을 저장하고 원본을 임시 저장소에 올린다.

    원본 키는 업로드 전에 DB에 기록한다(컨테이너가 중간에 종료돼도 정리 작업이 지울 수 있다).
    사용자당 처리 중 계약은 1개이며 유일 인덱스가 동시 업로드도 막는다.
    원본을 모두 올린 뒤 분석 작업을 시작하고 202를 준다. 분석 서비스가 없으면(analyzer None)
    아무것도 저장하지 않고 503이다.
    """
    check_consent(consent_version, consented)
    inspected = await _inspect(files)
    if analyzer is None:
        raise AppError(503, "service_unavailable", "계약서 분석을 사용할 수 없습니다")

    now = datetime.now(UTC)
    contract_id = uuid.uuid4()
    keys = [store.new_key() for _ in files]
    try:
        if diagnosis_id is not None:
            await _check_diagnosis(db, user_id, diagnosis_id)
        db.add(
            models.Contract(
                id=contract_id,
                user_id=user_id,
                diagnosis_id=diagnosis_id,
                status="processing",
                step="ocr",
                page_count=sum(item.pages for item in inspected),
                consent_version=consent_version,
                consented_at=now,
                created_at=now,
                updated_at=now,
                expires_at=now + timedelta(days=CONTRACT_DAYS),
            )
        )
        await db.flush()
        db.add_all(
            models.ContractFile(contract_id=contract_id, sort_order=order, blob_key=key)
            for order, key in enumerate(keys)
        )
        await db.commit()
    except IntegrityError as error:
        await db.rollback()
        if _is_processing_conflict(error):
            raise _processing() from None
        raise _database_error() from None
    except AppError:
        await db.rollback()
        raise
    except SQLAlchemyError:
        await db.rollback()
        raise _database_error() from None

    try:
        for key, data, item in zip(keys, files, inspected, strict=True):
            await store.save_as(key, data, item.media_type)
    except Exception as error:
        # 저장소 오류 메시지에는 주소가 섞일 수 있어 형식 이름만 남긴다.
        logger.error("계약서 원본 업로드 실패 error=%s", type(error).__name__)
        await _abandon_upload(db, store, contract_id, keys)
        raise AppError(503, "service_unavailable", "계약서를 저장하지 못했습니다") from None

    analyzer.start(
        contract_id,
        [
            AnalysisFile(blob_key=key, media_type=item.media_type, data=data)
            for key, data, item in zip(keys, files, inspected, strict=True)
        ],
    )
    logger.info("계약서 접수 files=%d pages=%d", len(files), sum(i.pages for i in inspected))
    return ContractAcceptedResponse(id=contract_id, status="processing", step="ocr")


async def create_manual_contract(
    db: AsyncSession, user_id: uuid.UUID, body: ContractManualCreateRequest
) -> ContractDetailResponse:
    """A41. 파일 없이 입력한 조건으로 확인을 마친(confirmed) 계약을 만든다.

    분석을 거치지 않으므로 처리 중 계약 1개 제한을 받지 않고 동의도 받지 않는다. 남길 원본이
    없으므로 `original_deleted_at`은 생성 시각이다. 조건 행은 업로드 계약처럼 9개를 모두 만들고,
    입력하지 않은 조건은 확인값이 NULL이다. 보관 기간과 조회·수정·반영·삭제는 업로드 계약과 같다.
    """
    values = plan_manual_terms(body)
    now = datetime.now(UTC)
    contract = models.Contract(
        id=uuid.uuid4(),
        user_id=user_id,
        diagnosis_id=body.diagnosis_id,
        status="confirmed",
        source="manual",
        step=None,
        page_count=None,
        consent_version=None,
        consented_at=None,
        original_deleted_at=now,
        created_at=now,
        updated_at=now,
        expires_at=now + timedelta(days=CONTRACT_DAYS),
    )
    try:
        if body.diagnosis_id is not None:
            await _check_diagnosis(db, user_id, body.diagnosis_id)
        db.add(contract)
        await db.flush()
        # 입력하지 않은 조건은 확인값을 넘기지 않아 JSON null이 아니라 SQL NULL로 둔다.
        db.add_all(
            models.ContractTerm(contract_id=contract.id, term_key=key)
            if key not in values
            else models.ContractTerm(
                contract_id=contract.id,
                term_key=key,
                confirmed_value=values[key],
                confirmed_at=now,
            )
            for key in TERM_KEYS
        )
        await db.commit()
        detail = await _detail(db, contract)
    except AppError:
        await db.rollback()
        raise
    except SQLAlchemyError:
        await db.rollback()
        raise _database_error() from None
    logger.info("계약서 직접 작성 terms=%d", len(values))
    return detail


async def delete_contract(
    db: AsyncSession, store: TempFileStore, user_id: uuid.UUID, contract_id: uuid.UUID
) -> bool:
    """A19. 계약을 취소 중으로 바꿔 조회를 막고, 원본과 계약 기록을 지운다.

    먼저 `canceling`으로 바꾼다(테이블 정의서 10장 1단계). 분석 작업은 `WHERE status =
    'processing'`로 결과를 저장하므로 처리 중이던 분석은 결과를 버린다. 본인 소유 + 취소 중 아님
    + 만료 전을 한 쿼리로 확인하고 어긋나면 404다. 요청을 기록하지 못하면 503이다. 모두 지웠으면
    True(204), 남았으면 False(202)이며 남은 것은 정리 작업(SCRUM-158)이 이어서 지운다.
    연결된 진단은 지우지 않는다.
    """
    now = datetime.now(UTC)
    try:
        requested = await db.scalar(
            update(models.Contract)
            .where(models.Contract.id == contract_id, *_visible_to(user_id))
            .values(status="canceling", updated_at=now)
            .returning(models.Contract.id)
        )
        if requested is None:
            await db.rollback()
        else:
            await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        raise _database_error() from None
    if requested is None:
        raise _not_found()
    try:
        finished = await purge_canceling_contracts(
            db, store, models.Contract.id == contract_id, now=now
        )
        await db.commit()
        return finished
    except SQLAlchemyError:
        # 요청은 이미 기록돼 조회가 막혔다. 남은 삭제는 정리 작업이 이어서 한다.
        await db.rollback()
        logger.warning("계약 삭제를 끝내지 못해 정리 작업에 넘긴다")
        return False


async def delete_contracts(
    db: AsyncSession, store: TempFileStore, user_id: uuid.UUID, ids: list[uuid.UUID]
) -> BulkDeleteResponse:
    """A40. 고른 계약을 한꺼번에 취소 중으로 바꿔 조회를 막고, 원본과 계약 기록을 지운다.

    규칙은 A19와 같다. 보이지 않는 계약(남의 것, 이미 지웠거나 취소 중·만료)은 오류 없이
    `not_found_ids`에 넣는다. 원본이 남으면 어느 계약이 남았는지 알 수 없어 요청이 기록된 계약
    모두를 `deleting_ids`로 알리고 정리 작업(SCRUM-158)이 이어서 지운다. 연결된 진단은
    지우지 않는다.
    """
    wanted = unique_ids(ids)
    now = datetime.now(UTC)
    try:
        requested = set(
            (
                await db.scalars(
                    update(models.Contract)
                    .where(models.Contract.id.in_(wanted), *_visible_to(user_id))
                    .values(status="canceling", updated_at=now)
                    .returning(models.Contract.id)
                )
            ).all()
        )
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        raise _database_error() from None
    found = [i for i in wanted if i in requested]
    not_found = [i for i in wanted if i not in requested]
    if not found:
        return BulkDeleteResponse(deleted_ids=[], deleting_ids=[], not_found_ids=not_found)
    try:
        finished = await purge_canceling_contracts(
            db, store, models.Contract.id.in_(found), now=now
        )
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        logger.warning("계약 선택 삭제를 끝내지 못해 정리 작업에 넘긴다")
        finished = False
    if finished:
        return BulkDeleteResponse(deleted_ids=found, deleting_ids=[], not_found_ids=not_found)
    return BulkDeleteResponse(deleted_ids=[], deleting_ids=found, not_found_ids=not_found)


# 결과 ID 없이 OCR 시작만 기록된 파일은 서비스의 24시간 자동 삭제에 맡긴다(테이블 정의서 8장).
UNIDENTIFIED_OCR_WAIT = timedelta(hours=24)


async def close_unidentified_ocr(db: AsyncSession, now: datetime) -> int:
    """정리 작업. OCR을 시작했지만 결과 ID를 받지 못한 파일을 24시간 뒤 삭제된 것으로 기록한다.

    ID가 없어 삭제 API로는 지울 수 없고 서비스의 24시간 자동 삭제만 남는다. 기록한 수를 돌려준다.
    이렇게 해야 `purge_canceling_contracts`가 그 파일 행과 계약을 지울 수 있다. 다시 불러도
    안전하다.
    """
    result = await db.execute(
        update(models.ContractFile)
        .where(
            models.ContractFile.ocr_started_at <= now - UNIDENTIFIED_OCR_WAIT,
            models.ContractFile.ocr_result_id.is_(None),
            models.ContractFile.ocr_deleted_at.is_(None),
        )
        .values(ocr_deleted_at=now)
    )
    await db.commit()
    return result.rowcount


async def expire_contracts(db: AsyncSession, now: datetime) -> int:
    """정리 작업. 만료된 계약을 취소 중으로 바꾸고 바꾼 수를 돌려준다.

    처리 중이어도 같은 순서로 취소한다(삭제 요청과 같다). 분석 작업은 `WHERE status =
    'processing'`로 결과를 저장하므로 취소된 작업은 결과를 버린다. 다시 불러도 안전하다.
    """
    result = await db.execute(
        update(models.Contract)
        .where(models.Contract.expires_at <= now, models.Contract.status != "canceling")
        .values(status="canceling", updated_at=now)
    )
    await db.commit()
    return result.rowcount


# 멈춘 분석 (A16, 정리 작업)

# 처리 중 계약이 이 시간 넘게 갱신되지 않으면 멈춘 것으로 본다(기획서 7번, API 명세서 A16).
STUCK_AFTER = timedelta(minutes=10)


async def _fail_stuck(db: AsyncSession, *conditions, now: datetime) -> int:
    """`conditions`에 맞는 멈춘 처리 중 계약을 실패(`timeout`)로 바꾸고 커밋한다.

    바꾼 수를 돌려준다.

    `WHERE status = 'processing'` 조건이라 분석 작업이 같은 때 끝났으면 한쪽만 적용된다. 분석
    작업이 아직 살아 있었다면 뒤늦은 결과 저장은 0건이라 버려진다. 파일 행은 건드리지 않아
    원본과 OCR 보관분은 `purge_ocr_leftovers`·`purge_failed_originals`가 지운다.
    """
    result = await db.execute(
        update(models.Contract)
        .where(
            models.Contract.status == "processing",
            models.Contract.updated_at <= now - STUCK_AFTER,
            *conditions,
        )
        .values(status="failed", step=None, error_code="timeout", updated_at=now)
    )
    await db.commit()
    return result.rowcount


async def fail_stuck_contracts(db: AsyncSession, now: datetime) -> int:
    """정리 작업. 10분 넘게 멈춘 처리 중 계약을 모두 실패로 바꾸고 바꾼 수를 돌려준다.

    다시 불러도 안전하다. 실패가 되면 사용자의 처리 중 계약 1개 제한도 풀린다.
    """
    return await _fail_stuck(db, now=now)


async def purge_ocr_leftovers(db: AsyncSession, ocr: OcrClient, now: datetime) -> tuple[int, int]:
    """정리 작업. 실패·취소 중인 계약에 남은 OCR 보관분을 결과 ID로 삭제한다.

    (지운 수, 남은 수)를 돌려준다. 삭제 3번 실패나 컨테이너 종료로 `ocr_result_id`가 남은
    파일이 대상이다. 삭제하면 결과 ID를 비우고 삭제 시각을 남기며, 실패하면 남겨 다음 실행이
    다시 시도한다. 처리 중 계약은 분석 작업이 쓰는 중이라 건드리지 않는다. 서비스는 이미 지운
    ID도 성공으로 돌려준다. 다시 불러도 안전하다.
    """
    files = (
        await db.execute(
            select(models.ContractFile.id, models.ContractFile.ocr_result_id)
            .join(models.Contract, models.Contract.id == models.ContractFile.contract_id)
            .where(
                models.Contract.status.in_(("failed", "canceling")),
                models.ContractFile.ocr_result_id.is_not(None),
                models.ContractFile.ocr_deleted_at.is_(None),
            )
        )
    ).all()
    # 외부 호출을 기다리는 동안 트랜잭션과 연결을 잡지 않는다.
    await db.rollback()

    deleted = 0
    remaining = 0
    for file in files:
        try:
            await ocr.delete(file.ocr_result_id)
        except (
            Exception
        ) as error:  # 취소(CancelledError)는 잡히지 않는다. 오류 내용은 남기지 않는다.
            logger.warning(
                "OCR 보관분 삭제 실패 file_id=%s error=%s", file.id, type(error).__name__
            )
            remaining += 1
            continue
        result = await db.execute(
            update(models.ContractFile)
            .where(
                models.ContractFile.id == file.id,
                models.ContractFile.ocr_result_id == file.ocr_result_id,
            )
            .values(ocr_result_id=None, ocr_deleted_at=now)
        )
        deleted += result.rowcount
    await db.commit()
    return deleted, remaining


async def purge_failed_originals(db: AsyncSession, store: TempFileStore, now: datetime) -> int:
    """정리 작업. 실패한 계약에 남은 Blob 원본을 지우고, 모두 지워진 계약에 삭제 시각을 남긴다.

    실패했는데 `original_deleted_at`이 비어 있는 계약이 대상이다(테이블 정의서 8장). Blob과 OCR
    보관분을 모두 지운 것을 확인한 계약만 기록하고, 아직 남은 계약 수를 돌려준다. 파일 행은 계약과
    함께 지운다. 다시 불러도 안전하다.
    """
    failed = and_(models.Contract.status == "failed", models.Contract.original_deleted_at.is_(None))
    files = (
        await db.execute(
            select(models.ContractFile.id, models.ContractFile.blob_key)
            .join(models.Contract, models.Contract.id == models.ContractFile.contract_id)
            .where(failed, models.ContractFile.blob_key.is_not(None))
        )
    ).all()
    await db.rollback()

    blob_deleted: list[uuid.UUID] = []
    for file in files:
        try:
            await store.delete(file.blob_key)
        except Exception as error:  # Blob·네트워크 오류. 취소(CancelledError)는 잡히지 않는다.
            logger.warning("임시 원본 삭제 실패 file_id=%s error=%s", file.id, type(error).__name__)
            continue
        blob_deleted.append(file.id)
    if blob_deleted:
        await db.execute(
            update(models.ContractFile)
            .where(models.ContractFile.id.in_(blob_deleted))
            .values(blob_key=None, blob_deleted_at=now)
        )
    undeleted = (
        exists()
        .where(
            models.ContractFile.contract_id == models.Contract.id,
            or_(
                models.ContractFile.blob_key.is_not(None),
                and_(
                    models.ContractFile.ocr_started_at.is_not(None),
                    models.ContractFile.ocr_deleted_at.is_(None),
                ),
            ),
        )
        .correlate(models.Contract)
    )
    await db.execute(
        update(models.Contract).where(failed, ~undeleted).values(original_deleted_at=now)
    )
    remaining = await db.scalar(select(func.count()).select_from(models.Contract).where(failed))
    await db.commit()
    return remaining


@asynccontextmanager
async def open_ocr_client(endpoint: str | None) -> AsyncIterator[OcrClient | None]:
    """정리 작업이 OCR 보관분을 지우는 데 쓸 클라이언트. 주소가 없으면 None이다.

    인증은 관리 ID(`DefaultAzureCredential`)로 한다. 클라이언트는 이벤트 루프에 묶여 있어 정리
    작업이 시작한 뒤 이 안에서 열고 닫는다.
    """
    if not endpoint:
        yield None
        return

    from azure.identity.aio import DefaultAzureCredential

    from ai_core.contract.ocr_azure import AzureOcrClient

    async with DefaultAzureCredential() as credential:
        async with AzureOcrClient(endpoint, credential) as ocr:
            yield ocr


async def purge_all_canceling_contracts(
    db: AsyncSession, store: TempFileStore, now: datetime
) -> int:
    """정리 작업. 취소 중인 모든 계약의 원본과 기록을 지우고 남은 계약 수를 돌려준다.

    사용자가 삭제를 요청했지만 끝내지 못한 것(A19·A02)과 만료된 계약이 대상이다. 결과 ID가 있는
    OCR 보관분이 남은 계약은 남고, `purge_ocr_leftovers`가 먼저 지운 뒤에야 지워진다. 다시
    불러도 안전하다.
    """
    await purge_canceling_contracts(db, store, now=now)
    remaining = await db.scalar(
        select(func.count())
        .select_from(models.Contract)
        .where(models.Contract.status == "canceling")
    )
    await db.commit()
    return remaining


async def purge_canceling_contracts(
    db: AsyncSession, store: TempFileStore, *conditions, now: datetime
) -> bool:
    """`conditions`에 맞는 취소 중 계약의 원본과 기록을 지운다. 모두 지웠으면 True.

    A02·A19·A30이 함께 쓴다. 다시 불러도 안전하다. 원본을 지우는 동안에는 트랜잭션을 잡지
    않는다. 파일 행은 Blob과 OCR 보관분을 모두 지운 뒤에만 지우고, 파일 행이 남은 계약은
    RESTRICT 때문에 남긴다. 처음 읽은 뒤에 OCR 상태가 바뀔 수 있어 지울 때도 다시 확인한다.
    OCR 보관분 삭제는 `purge_ocr_leftovers`가 맡는다.
    커밋은 부르는 쪽이 한다.
    """
    canceling = models.Contract.status == "canceling"
    files = (
        await db.execute(
            select(
                models.ContractFile.id,
                models.ContractFile.blob_key,
                models.ContractFile.ocr_started_at,
                models.ContractFile.ocr_deleted_at,
            )
            .join(models.Contract, models.Contract.id == models.ContractFile.contract_id)
            .where(canceling, *conditions)
        )
    ).all()
    await db.rollback()

    blob_deleted: list[uuid.UUID] = []
    finished: list[uuid.UUID] = []
    for file in files:
        if file.blob_key is not None:
            try:
                await store.delete(file.blob_key)
            except Exception:  # Blob·네트워크 오류. 취소(CancelledError)는 잡히지 않는다.
                logger.warning("임시 원본 삭제 실패 file_id=%s", file.id)
                continue
            blob_deleted.append(file.id)
        if file.ocr_started_at is None or file.ocr_deleted_at is not None:
            finished.append(file.id)

    if blob_deleted:
        await db.execute(
            update(models.ContractFile)
            .where(models.ContractFile.id.in_(blob_deleted))
            .values(blob_key=None, blob_deleted_at=now)
        )
    if finished:
        await db.execute(
            delete(models.ContractFile).where(
                models.ContractFile.id.in_(finished),
                or_(
                    models.ContractFile.ocr_started_at.is_(None),
                    models.ContractFile.ocr_deleted_at.is_not(None),
                ),
            )
        )
    has_files = (
        exists()
        .where(models.ContractFile.contract_id == models.Contract.id)
        .correlate(models.Contract)
    )
    # 조건·위험 결과·이 계약으로 만든 계산은 CASCADE로 함께 지워진다.
    await db.execute(delete(models.Contract).where(canceling, *conditions, ~has_files))
    remaining = await db.scalar(
        select(func.count()).select_from(models.Contract).where(canceling, *conditions)
    )
    return remaining == 0


# 조건 값 검사 (A17)


class _EarlyTermination(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    allowed: StrictBool | None
    penalty_amount: StrictInt | None = Field(ge=0, le=MAX_AMOUNT)
    notice_months: StrictInt | None = Field(ge=0, le=120)
    penalty_covers_remaining_rent: StrictBool | None


class _Restoration(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    scope: str | None = Field(max_length=500)
    estimated_cost: StrictInt | None = Field(ge=0, le=MAX_AMOUNT)


def _amount(minimum: int) -> Callable[[Any], bool]:
    # bool은 int의 하위 형식이라 따로 막는다.
    return lambda v: type(v) is int and minimum <= v <= MAX_AMOUNT


def _is_date(value: Any) -> bool:
    if not isinstance(value, str) or not DATE_TEXT.fullmatch(value):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def _is_rate(value: Any) -> bool:
    return type(value) in (int, float) and 0 <= value <= 1


def _matches(model: type[BaseModel]) -> Callable[[Any], bool]:
    def check(value: Any) -> bool:
        try:
            model.model_validate(value)
        except ValidationError:
            return False
        return True

    return check


VALUE_CHECKS: dict[str, Callable[[Any], bool]] = {
    "deposit": _amount(0),
    "monthly_rent": _amount(1),
    "management_fee": _amount(0),
    "rent_vat_included": lambda v: type(v) is bool,
    "start_date": _is_date,
    "end_date": _is_date,
    "annual_increase_rate": _is_rate,
    "early_termination": _matches(_EarlyTermination),
    "restoration": _matches(_Restoration),
}


@dataclass(frozen=True)
class TermsUpdate:
    # 저장할 확인값. None은 확인 취소다.
    values: dict[str, Any]
    status: str


def plan_terms_update(
    status: str, confirmed: Mapping[str, Any], body: ContractTermsUpdateRequest
) -> TermsUpdate:
    """DB를 쓰지 않고 A17 요청을 검사한다. 하나라도 틀리면 아무것도 저장하지 않도록 먼저 부른다.

    `confirmed`는 지금 확인돼 있는 값이다. 시작·종료일과 필수 조건은 이 값과 요청을 합쳐 본다.
    """
    if status == "processing":
        raise AppError(409, "contract_processing", "계약서를 분석하는 중입니다")
    if status == "failed":
        raise AppError(409, "contract_failed", "분석에 실패한 계약서입니다")

    values = _checked_values(body.terms)
    merged = {k: v for k, v in {**confirmed, **values}.items() if v is not None}
    _check_period(merged)
    if body.complete and any(key not in merged for key in REQUIRED_TERMS):
        raise AppError(422, "terms_incomplete", "월세와 계약 시작일·종료일을 확인해 주세요")
    return TermsUpdate(values=values, status="confirmed" if body.complete else "needs_review")


def _checked_values(terms) -> dict[str, Any]:
    """조건 키마다 값의 형식을 검사한다. None은 확인 취소(A17) 또는 입력 안 함(A41)이다."""
    values = {}
    for term in terms:
        value = term.confirmed_value
        if value is not None and not VALUE_CHECKS[term.term_key](value):
            raise _invalid_term(term.term_key)
        values[term.term_key] = value
    return values


def _check_period(values: Mapping[str, Any]) -> None:
    start, end = values.get("start_date"), values.get("end_date")
    if start is not None and end is not None and start >= end:
        raise _invalid_term("start_date")


def plan_manual_terms(body: ContractManualCreateRequest) -> dict[str, Any]:
    """DB를 쓰지 않고 A41 요청을 검사해 저장할 확인값(None 제외)을 준다. 규칙은 A17과 같다."""
    values = {k: v for k, v in _checked_values(body.terms).items() if v is not None}
    _check_period(values)
    if any(key not in values for key in REQUIRED_TERMS):
        raise AppError(422, "terms_incomplete", "월세와 계약 시작일·종료일을 입력해 주세요")
    return values


# 조회 (A16)


def _visible_to(user_id: uuid.UUID):
    """사용자 자료의 조회 조건: 본인 소유 + 취소 중 아님 + 만료 전."""
    return (
        models.Contract.user_id == user_id,
        models.Contract.status != "canceling",
        models.Contract.expires_at > func.now(),
    )


async def _linked_diagnosis(db: AsyncSession, contract: models.Contract) -> uuid.UUID | None:
    """연결한 진단을 볼 수 없으면(삭제 요청·만료) 연결이 풀린 것으로 보고 null을 준다."""
    if contract.diagnosis_id is None:
        return None
    return await db.scalar(
        select(Diagnosis.id).where(
            Diagnosis.id == contract.diagnosis_id,
            Diagnosis.user_id == contract.user_id,
            Diagnosis.deletion_requested_at.is_(None),
            Diagnosis.expires_at > func.now(),
        )
    )


async def _terms(db: AsyncSession, contract_id: uuid.UUID) -> list[ContractTerm]:
    rows = (
        await db.scalars(
            select(models.ContractTerm).where(models.ContractTerm.contract_id == contract_id)
        )
    ).all()
    order = {key: index for index, key in enumerate(TERM_KEYS)}
    return [
        ContractTerm(
            term_key=row.term_key,
            extracted_value=row.extracted_value,
            confirmed_value=row.confirmed_value,
            evidence_text=row.evidence_text,
            page_no=row.page_no,
            confidence=None if row.confidence is None else float(row.confidence),
        )
        for row in sorted(rows, key=lambda r: order[r.term_key])
    ]


async def _findings(db: AsyncSession, contract_id: uuid.UUID) -> list[ContractFinding]:
    finding, law = models.ContractFinding, models.LawArticle
    rows = (
        await db.execute(
            select(finding, law)
            .join(models.RiskRule, models.RiskRule.id == finding.rule_id)
            .outerjoin(law, law.id == models.RiskRule.law_article_id)
            .where(finding.contract_id == contract_id)
            .order_by(finding.page_no.asc().nulls_last(), finding.rule_id, finding.id)
        )
    ).all()
    return [
        ContractFinding(
            id=f.id,
            rule_id=f.rule_id,
            severity=f.severity,
            evidence_text=f.evidence_text,
            page_no=f.page_no,
            reason=f.reason,
            check_points=f.check_points,
            suggestion=f.suggestion,
            question=f.question,
            law=None
            if a is None
            else ContractLaw(
                law_name=a.law_name,
                article_no=a.article_no,
                source_url=a.source_url,
                effective_on=a.effective_on,
                checked_at=a.checked_at,
            ),
            confidence=float(f.confidence),
        )
        for f, a in rows
    ]


async def _law_check(db: AsyncSession, contract: models.Contract) -> ContractLawCheck | None:
    """R01–R08 밖 조항의 법령 확인. 실행하지 않은 계약은 None이다."""
    if contract.law_check_status is None:
        return None
    check = models.ContractAdditionalCheck
    rows = (
        await db.scalars(
            select(check)
            .where(check.contract_id == contract.id)
            .order_by(check.page_no, check.line_no, check.id)
        )
    ).all()
    return ContractLawCheck(
        status=contract.law_check_status,
        items=[
            ContractAdditionalCheck(
                id=row.id,
                page_no=row.page_no,
                evidence_text=row.evidence_text,
                reason=row.reason,
                check_points=row.check_points,
                question=row.question,
                laws=[ContractLawCitation(**law) for law in row.laws],
            )
            for row in rows
        ],
    )


def _judgments(contract: models.Contract) -> ContractJudgments | None:
    """특약별 판정. 실행하지 않은 계약은 None이다. 저장 형식은 테이블 정의서 11장을 따른다."""
    saved = contract.judgments
    if saved is None:
        return None
    # 구절·쉬운 설명을 담기 전에 저장한 판정에는 이 키가 없다.
    return ContractJudgments(
        status=saved["status"],
        items=[
            ContractJudgment(
                **{
                    "phrase": None,
                    "source": "ocr",
                    **item,
                    "laws": [{"plain": None, **law} for law in item["laws"]],
                }
            )
            for item in saved["items"]
        ],
    )


async def _application(db: AsyncSession, contract_id: uuid.UUID) -> ContractApplication | None:
    """가장 최근의 계약 반영 계산(A18). 저장 형식은 테이블 정의서 11장을 따른다."""
    simulation = (
        await db.scalars(
            select(Simulation)
            .where(Simulation.contract_id == contract_id, Simulation.source == "contract")
            .order_by(Simulation.created_at.desc(), Simulation.id.desc())
            .limit(1)
        )
    ).first()
    if simulation is None:
        return None
    comparison = simulation.comparison or {}
    return ContractApplication(
        before=comparison["before"],
        after=comparison["after"],
        term_changes=comparison["term_changes"],
        assumptions=simulation.assumptions,
        simulation_id=simulation.id,
        exit=simulation.inputs["exit"],
        created_at=simulation.created_at,
    )


async def _terms_and_law_check(
    db: AsyncSession, contract: models.Contract
) -> tuple[list[ContractTerm], ContractLawCheck | None]:
    return await _terms(db, contract.id), await _law_check(db, contract)


async def _detail(db: AsyncSession, contract: models.Contract) -> ContractDetailResponse:
    analyzed = contract.status in ANALYZED
    # 연결된 진단, 조건, 위험 특약, 법령 확인, 계약 반영 결과는 서로 독립이라 세션을 나눠 동시에
    # 읽는다(SCRUM-399). DB가 다른 지역이라 차례로 읽으면 왕복이 쌓인다. 처리 중·실패 계약은
    # 조건과 특약을 읽지 않는다. 계약 반영 결과는 진단을 볼 수 없으면 쓰지 않으므로 먼저 읽어 두고
    # 버린다. 한쪽이 실패하면 나머지를 취소하고 그 오류를 그대로 올린다.
    try:
        async with AsyncExitStack() as stack:
            application_db = await stack.enter_async_context(side_session(db))
            sessions = (
                [await stack.enter_async_context(side_session(db)) for _ in range(2)]
                if analyzed
                else []
            )
            async with asyncio.TaskGroup() as group:
                diagnosis_task = group.create_task(_linked_diagnosis(db, contract))
                application_task = group.create_task(_application(application_db, contract.id))
                if analyzed:
                    terms_task = group.create_task(_terms_and_law_check(sessions[0], contract))
                    findings_task = group.create_task(_findings(sessions[1], contract.id))
    except BaseExceptionGroup as failed:
        raise failed.exceptions[0] from None
    diagnosis_id = diagnosis_task.result()
    terms, law_check = terms_task.result() if analyzed else ([], None)
    return ContractDetailResponse(
        id=contract.id,
        diagnosis_id=diagnosis_id,
        status=contract.status,
        source=contract.source,
        step=contract.step if contract.status == "processing" else None,
        original_deleted=contract.original_deleted_at is not None,
        # 처리 중과 실패에는 빈 배열이다.
        terms=terms,
        findings=findings_task.result() if analyzed else [],
        law_check=law_check,
        judgments=_judgments(contract) if analyzed else None,
        # 비교에는 진단 입력이 들어 있어, 진단을 볼 수 없으면 삭제 전이라도 주지 않는다.
        application=None if diagnosis_id is None else application_task.result(),
        error_code=contract.error_code,
        created_at=contract.created_at,
        expires_at=contract.expires_at,
        notice=NOTICE,
    )


async def _find(
    db: AsyncSession, user_id: uuid.UUID, contract_id: uuid.UUID, lock: bool = False
) -> models.Contract:
    query = select(models.Contract).where(models.Contract.id == contract_id, *_visible_to(user_id))
    if lock:
        # 같은 계약을 동시에 고치면 차례로 처리한다.
        query = query.with_for_update()
    contract = (await db.scalars(query)).first()
    if contract is None:
        raise _not_found()
    return contract


async def get_contract(
    db: AsyncSession, user_id: uuid.UUID, contract_id: uuid.UUID
) -> ContractDetailResponse:
    """A16. 다른 사용자의 계약, 취소 중이거나 만료된 계약은 404다.

    10분 넘게 갱신되지 않은 처리 중 계약은 조회할 때 실패(`timeout`)로 바꾼다. 원본과 OCR 보관분은
    정리 작업이 지운다.
    """
    try:
        contract = await _find(db, user_id, contract_id)
        if contract.status == "processing" and contract.updated_at <= _now() - STUCK_AFTER:
            if await _fail_stuck(db, models.Contract.id == contract_id, now=_now()):
                contract = await _find(db, user_id, contract_id)
        return await _detail(db, contract)
    except SQLAlchemyError:
        raise _database_error() from None


# 목록 (A32)


async def list_contracts(
    db: AsyncSession, user_id: uuid.UUID, limit: int, cursor: str | None
) -> ContractListResponse:
    """A32. `created_at` 내림차순, 같으면 `id` 내림차순. 마지막 쪽의 `next_cursor`는 null."""
    contract = models.Contract
    # 전체 개수는 쪽과 관계없이 같은 값이어야 하므로 커서 조건을 걸지 않는다. 같은 문장의 열로
    # 함께 읽어 왕복을 줄인다(SCRUM-396). 바깥 쿼리와 같은 표를 쓰므로 상관 관계를 끈다.
    total_column = (
        select(func.count())
        .select_from(contract)
        .where(*_visible_to(user_id))
        .correlate(None)
        .scalar_subquery()
    )
    query = (
        select(
            contract.id,
            contract.status,
            contract.source,
            contract.created_at,
            contract.expires_at,
            Diagnosis.id.label("diagnosis_id"),
            Diagnosis.address,
            Diagnosis.category_id,
            total_column.label("total"),
        )
        # 볼 수 없는 진단(삭제 요청·만료)은 조인되지 않아 연결이 풀린 것으로 나간다.
        .outerjoin(
            Diagnosis,
            and_(
                Diagnosis.id == contract.diagnosis_id,
                Diagnosis.user_id == contract.user_id,
                Diagnosis.deletion_requested_at.is_(None),
                Diagnosis.expires_at > func.now(),
            ),
        )
        .where(*_visible_to(user_id))
        .order_by(contract.created_at.desc(), contract.id.desc())
        # 다음 쪽이 있는지 알려고 하나 더 읽는다.
        .limit(limit + 1)
    )
    if cursor is not None:
        query = query.where(tuple_(contract.created_at, contract.id) < decode_cursor(cursor))
    try:
        rows = (await db.execute(query)).all()
        if rows:
            total = rows[0].total
        else:
            # 빈 쪽(목록이 비었거나 마지막 쪽을 지난 커서)에는 열을 읽을 행이 없어 따로 센다.
            total = await db.scalar(select(total_column))
    except SQLAlchemyError:
        raise _database_error() from None

    page = rows[:limit]
    return ContractListResponse(
        items=[
            ContractListItem(
                id=row.id,
                status=row.status,
                source=row.source,
                diagnosis=None
                if row.diagnosis_id is None
                else ContractListDiagnosis(
                    id=row.diagnosis_id, address=row.address, category_id=row.category_id
                ),
                created_at=row.created_at,
                expires_at=row.expires_at,
            )
            for row in page
        ],
        next_cursor=encode_cursor(page[-1].created_at, page[-1].id) if len(rows) > limit else None,
        total=total,
    )


# 특약 직접 추가·삭제 (A47·A48)

# 직접 추가한 특약은 자동 분석을 하지 않는다. 계약서 글을 외부 분석 서비스로 보내려면 개인정보
# 마스킹을 거쳐야 해서, 사용자가 적은 글은 저장만 하고 위험 여부를 판단하지 않는다.
MAX_USER_CLAUSES = 20
USER_CLAUSE_REASON = "직접 추가한 특약이에요. 자동 분석을 하지 않아 위험한지는 판단하지 않았어요."
USER_CLAUSE_CHECK_POINTS = ["계약서 원문과 같은 내용인지", "금액·기간·조건이 분명하게 적혀 있는지"]
USER_CLAUSE_QUESTION = "이 특약이 어떤 뜻이고 어떤 경우에 적용되는지 설명해 주실 수 있나요?"


def check_clause_target(contract: models.Contract) -> dict[str, Any]:
    """특약을 더하거나 지울 수 있는 계약인지 검사하고 저장된 판정을 돌려준다. 상태를 먼저 본다."""
    if contract.status == "processing":
        raise AppError(409, "contract_processing", "계약서를 분석하는 중입니다")
    if contract.status == "failed":
        raise AppError(409, "contract_failed", "분석에 실패한 계약서입니다")
    if contract.judgments is None:
        # 직접 작성한 계약, 판정을 실행하지 않은 계약(옛 분석·검색 설정 없음)에는 특약 목록이 없다.
        raise AppError(409, "judgments_unavailable", "특약 목록이 없는 계약입니다")
    return dict(contract.judgments)


def new_user_clause(body: ContractClauseCreateRequest, number: int) -> dict[str, Any]:
    """직접 추가한 특약 한 줄. 같은 쪽의 읽은 줄보다 뒤에 오도록 줄 번호를 크게 둔다."""
    return {
        "id": str(uuid.uuid4()),
        "page_no": body.page_no or 0,
        "line_no": 10_000 + number,
        "evidence_text": body.text,
        "verdict": "check",
        "phrase": None,
        "rule_id": None,
        "severity": None,
        "reason": USER_CLAUSE_REASON,
        "check_points": list(USER_CLAUSE_CHECK_POINTS),
        "question": USER_CLAUSE_QUESTION,
        "laws": [],
        "source": "user",
    }


async def add_clause(
    db: AsyncSession, user_id: uuid.UUID, contract_id: uuid.UUID, body: ContractClauseCreateRequest
) -> ContractDetailResponse:
    """A47. 읽지 못한 특약을 직접 적어 목록에 더한다. 외부 서비스는 부르지 않는다."""
    try:
        contract = await _find(db, user_id, contract_id, lock=True)
        saved = check_clause_target(contract)
        if body.page_no is not None and contract.page_count and body.page_no > contract.page_count:
            await db.rollback()
            raise AppError(422, "validation_error", "올린 계약서의 쪽 수보다 큰 쪽입니다")
        added = sum(1 for item in saved["items"] if item.get("source") == "user")
        if added >= MAX_USER_CLAUSES:
            await db.rollback()
            raise AppError(
                409, "clause_limit", f"특약은 {MAX_USER_CLAUSES}개까지 직접 추가할 수 있습니다"
            )
        saved["items"] = [*saved["items"], new_user_clause(body, added)]
        return await _save_judgments(db, contract, saved)
    except SQLAlchemyError:
        await db.rollback()
        raise _database_error() from None


async def delete_clause(
    db: AsyncSession, user_id: uuid.UUID, contract_id: uuid.UUID, clause_id: uuid.UUID
) -> ContractDetailResponse:
    """A48. 직접 추가한 특약만 지운다. 계약서에서 읽은 특약이나 없는 특약은 404다."""
    try:
        contract = await _find(db, user_id, contract_id, lock=True)
        saved = check_clause_target(contract)
        kept = [
            item
            for item in saved["items"]
            if not (item["id"] == str(clause_id) and item.get("source") == "user")
        ]
        if len(kept) == len(saved["items"]):
            await db.rollback()
            raise AppError(404, "not_found", "특약을 찾을 수 없습니다")
        saved["items"] = kept
        return await _save_judgments(db, contract, saved)
    except SQLAlchemyError:
        await db.rollback()
        raise _database_error() from None


async def _save_judgments(
    db: AsyncSession, contract: models.Contract, saved: dict[str, Any]
) -> ContractDetailResponse:
    now = datetime.now(UTC)
    await db.execute(
        update(models.Contract)
        .where(models.Contract.id == contract.id)
        .values(judgments=saved, updated_at=now)
    )
    await db.commit()
    contract.judgments, contract.updated_at = saved, now
    return await _detail(db, contract)


# 진단 연결 (A33)


def check_link_request(status: str, body: ContractDiagnosisLinkRequest) -> None:
    """DB를 쓰지 않고 계약 상태와 같은 자리 확인을 검사한다. 상태를 먼저 본다."""
    if status == "processing":
        raise AppError(409, "contract_processing", "계약서를 분석하는 중입니다")
    if status == "failed":
        raise AppError(409, "contract_failed", "분석에 실패한 계약서입니다")
    # 해제할 때는 확인값을 보지 않는다. 지금과 같은 진단이어도 연결 요청이면 확인이 필요하다.
    if body.diagnosis_id is not None and body.same_place_confirmed is not True:
        raise AppError(422, "same_place_unconfirmed", "같은 자리의 계약서인지 확인해 주세요")


async def link_diagnosis(
    db: AsyncSession,
    user_id: uuid.UUID,
    contract_id: uuid.UUID,
    body: ContractDiagnosisLinkRequest,
) -> ContractDetailResponse:
    """A33. 진단을 연결·변경·해제하고 이 계약으로 만든 반영 계산을 지운다.

    지금과 같은 진단이면 아무것도 바꾸지 않는다. 진단 행은 잠그지 않는다. 데이터 삭제(A02)는
    진단을 먼저, 계약을 나중에 갱신해 계약을 잡은 채 진단까지 잠그면 서로 기다릴 수 있다.
    """
    try:
        # A17·A18과 같은 계약을 동시에 다루면 차례로 처리해, 이전 진단의 계산이 남지 않게 한다.
        contract = await _find(db, user_id, contract_id, lock=True)
        try:
            check_link_request(contract.status, body)
            if body.diagnosis_id is not None:
                await _check_diagnosis(db, user_id, body.diagnosis_id)
        except AppError:
            await db.rollback()
            raise

        if contract.diagnosis_id == body.diagnosis_id:
            # 바꿀 것이 없어 잠금만 푼다. 되돌리면 읽은 계약이 만료돼 다시 읽어야 한다.
            await db.commit()
            return await _detail(db, contract)

        now = datetime.now(UTC)
        await db.execute(
            delete(Simulation).where(
                Simulation.contract_id == contract_id, Simulation.source == "contract"
            )
        )
        await db.execute(
            update(models.Contract)
            .where(models.Contract.id == contract_id)
            .values(diagnosis_id=body.diagnosis_id, updated_at=now)
        )
        await db.commit()
        contract.diagnosis_id, contract.updated_at = body.diagnosis_id, now
        return await _detail(db, contract)
    except SQLAlchemyError:
        await db.rollback()
        raise _database_error() from None


# 조건 확인 (A17)


async def update_terms(
    db: AsyncSession, user_id: uuid.UUID, contract_id: uuid.UUID, body: ContractTermsUpdateRequest
) -> ContractDetailResponse:
    """A17. 보낸 조건만 바꾸고 `complete`에 따라 confirmed 또는 needs_review로 둔다.

    confirmed 상태에서 부르면 값과 관계없이 이 계약으로 만든 반영 계산을 지운다.
    """
    try:
        contract = await _find(db, user_id, contract_id, lock=True)
        confirmed = await _confirmed_values(db, contract_id)
        try:
            plan = plan_terms_update(contract.status, confirmed, body)
        except AppError:
            await db.rollback()
            raise

        now = datetime.now(UTC)
        for key, value in plan.values.items():
            changes = {
                # JSON null이 아니라 SQL NULL로 저장해 확인 전과 같게 둔다.
                "confirmed_value": null() if value is None else value,
                "confirmed_at": None if value is None else now,
            }
            row = insert(models.ContractTerm).values(contract_id=contract_id, term_key=key)
            # 분석이 끝나면 9개 행이 있어야 하지만, 없으면 확인값을 잃지 않게 새로 만든다.
            await db.execute(
                row.values(**changes).on_conflict_do_update(
                    index_elements=[models.ContractTerm.contract_id, models.ContractTerm.term_key],
                    set_=changes,
                )
            )
        if contract.status == "confirmed":
            await db.execute(
                delete(Simulation).where(
                    Simulation.contract_id == contract_id, Simulation.source == "contract"
                )
            )
        await db.execute(
            update(models.Contract)
            .where(models.Contract.id == contract_id)
            .values(status=plan.status, updated_at=now)
        )
        await db.commit()
        contract.status, contract.updated_at = plan.status, now
        return await _detail(db, contract)
    except SQLAlchemyError:
        await db.rollback()
        raise _database_error() from None


async def _confirmed_values(db: AsyncSession, contract_id: uuid.UUID) -> dict[str, Any]:
    """지금 확인돼 있는 조건 값. 확인하지 않은(추출만 된) 값은 넣지 않는다."""
    rows = await db.execute(
        select(models.ContractTerm.term_key, models.ContractTerm.confirmed_value).where(
            models.ContractTerm.contract_id == contract_id,
            models.ContractTerm.confirmed_value.is_not(None),
        )
    )
    return dict(rows.tuples().all())


# 계약 조건 반영 (A18)

ASSUMPTION_SAME_EXIT = "종료 시점과 남은 의무 개월 수는 전후 같음"
ASSUMPTION_VAT_FROM_DIAGNOSIS = "월세의 부가세 포함 여부는 진단 입력을 따름"
# 확인값으로 진단 비용을 덮어쓰는 조건
COST_TERMS = ("monthly_rent", "rent_vat_included", "management_fee")
# 진단 입력에도 있는 조건. 나머지 조건의 before는 null이다.
DIAGNOSIS_TERMS = ("deposit", *COST_TERMS)
# 예상 손실 산식이 보증금을 빼고, 종료 시점은 `exit`로 받으므로 손익에 영향이 없다.
NOT_AFFECTING_PROFIT = ("deposit", "start_date", "end_date")
RATE_STEP = Decimal("0.0001")


@dataclass(frozen=True)
class ApplicationPlan:
    """A18 한 번의 계산 결과. DB를 쓰지 않는 순수 값이다."""

    costs: dict[str, Any]
    applied_terms: list[str]
    before: ContractProfitSnapshot
    after: ContractProfitSnapshot
    affordable_rent: int | None
    term_changes: list[ContractTermChange]
    assumptions: list[str]
    exit: dict[str, Any]

    def inputs(self) -> dict[str, Any]:
        """`simulations.inputs`: costs(덮어쓴 뒤의 전체 비용), exit, applied_terms."""
        return {"costs": self.costs, "exit": self.exit, "applied_terms": self.applied_terms}

    def comparison(self) -> dict[str, Any]:
        """`simulations.comparison`: A18의 before, after, term_changes."""
        return {
            "before": self.before.model_dump(mode="json"),
            "after": self.after.model_dump(mode="json"),
            "term_changes": [change.model_dump(mode="json") for change in self.term_changes],
        }


def _profit_input(costs: Mapping[str, Any]) -> ProfitInput:
    return ProfitInput(
        monthly_rent=costs["monthly_rent"],
        rent_vat_included=costs["rent_vat_included"],
        management_fee=costs["management_fee"],
        labor_cost=costs["labor_cost"],
        other_fixed_cost=costs["other_fixed_cost"],
        variable_cost_rate=costs["variable_cost_rate"],
        expected_monthly_sales=costs["expected_monthly_sales"],
    )


def _increase_rate(value: float | None) -> Decimal | None:
    """손실 계산은 인상률을 소수 넷째 자리까지 받으므로 0.5에서 올려 맞춘다. 1(100%)은 계산할 수
    없어 422다."""
    if value is None:
        return None
    rate = Decimal(str(value)).quantize(RATE_STEP, rounding=ROUND_HALF_UP)
    if rate >= 1:
        raise AppError(422, "validation_error", "확인한 연 인상률로는 계산할 수 없습니다")
    return rate


def _snapshot(costs: ProfitInput, profit, loss) -> ContractProfitSnapshot:
    return ContractProfitSnapshot(
        monthly_rent=supply_rent(costs.monthly_rent, costs.rent_vat_included),
        break_even_sales=profit.break_even_sales,
        monthly_profit=profit.monthly_profit,
        estimated_loss=loss.estimated_loss,
    )


def plan_application(
    cost_input: Mapping[str, Any], confirmed: Mapping[str, Any], exit_body: ContractApplyExit
) -> ApplicationPlan:
    """확인한 조건만 진단 입력 위에 덮어 손익과 예상 손실을 다시 계산한다.

    before는 진단 입력과 직접 입력한 종료 값만, after는 확인한 계약값도 쓴다. 확인하지 않은
    조건은 진단 입력을 유지한다. 생존확률은 다루지 않는다.
    """
    costs = dict(cost_input)
    applied = [key for key in COST_TERMS if confirmed.get(key) is not None]
    costs.update({key: confirmed[key] for key in applied})
    assumptions = []
    if "monthly_rent" in applied and "rent_vat_included" not in applied:
        assumptions.append(ASSUMPTION_VAT_FROM_DIAGNOSIS)

    early = confirmed.get("early_termination") or {}
    restoration = confirmed.get("restoration") or {}
    contract_terms = ContractExitTerms(
        restoration_cost=restoration.get("estimated_cost"),
        penalty_amount=early.get("penalty_amount"),
        penalty_covers_remaining_rent=early.get("penalty_covers_remaining_rent"),
        rent_increase_rate=_increase_rate(confirmed.get("annual_increase_rate")),
    )
    applied += [
        key
        for key in ("annual_increase_rate", "early_termination", "restoration")
        if confirmed.get(key) is not None
    ]

    exit_values = exit_body.model_dump()
    exit_input = ExitInput(**exit_values)
    sunk = {"key_money": cost_input["key_money"], "facility_cost": cost_input["facility_cost"]}

    before_input, after_input = _profit_input(cost_input), _profit_input(costs)
    before_profit, after_profit = calculate_profit(before_input), calculate_profit(after_input)
    before_loss = estimate_loss(before_input, exit_input=exit_input, **sunk)
    after_loss = estimate_loss(after_input, exit_input=exit_input, contract=contract_terms, **sunk)

    term_changes = []
    for key in TERM_KEYS:
        after = confirmed.get(key)
        before = cost_input.get(key) if key in DIAGNOSIS_TERMS else None
        if after is None or after == before:
            continue
        term_changes.append(
            ContractTermChange(
                term_key=key,
                before=before,
                after=after,
                affects_profit=key not in NOT_AFFECTING_PROFIT,
            )
        )

    return ApplicationPlan(
        costs=costs,
        applied_terms=[key for key in TERM_KEYS if key in applied],
        before=_snapshot(before_input, before_profit, before_loss),
        after=_snapshot(after_input, after_profit, after_loss),
        affordable_rent=after_profit.affordable_rent,
        term_changes=term_changes,
        assumptions=[*after_loss.assumptions, *assumptions, ASSUMPTION_SAME_EXIT],
        exit=exit_values,
    )


async def _linked_cost_input(
    db: AsyncSession, contract: models.Contract
) -> Mapping[str, Any] | None:
    """연결한 진단의 비용 입력. 연결 전이거나 진단이 삭제 요청·만료됐으면 None이다."""
    if contract.diagnosis_id is None:
        return None
    return await db.scalar(
        select(Diagnosis.cost_input).where(
            Diagnosis.id == contract.diagnosis_id,
            Diagnosis.user_id == contract.user_id,
            Diagnosis.deletion_requested_at.is_(None),
            Diagnosis.expires_at > func.now(),
        )
    )


async def apply_contract(
    db: AsyncSession, user_id: uuid.UUID, contract_id: uuid.UUID, body: ContractApplyRequest
) -> ContractApplication:
    """A18. 확인을 마친 계약의 조건을 연결된 진단에 반영해 `source='contract'` 계산을 만든다.

    부를 때마다 새로 만들고 A16에는 가장 최근 것만 준다. 진단의 생존확률은 바꾸지 않는다.
    """
    try:
        # A17과 같은 계약을 동시에 다루면 차례로 처리해, 지운 계산이 다시 생기지 않게 한다.
        contract = await _find(db, user_id, contract_id, lock=True)
        try:
            if contract.status == "failed":
                raise AppError(409, "contract_failed", "분석에 실패한 계약서입니다")
            if contract.status != "confirmed":
                raise AppError(409, "contract_not_confirmed", "계약 조건 확인을 먼저 마쳐 주세요")
            cost_input = await _linked_cost_input(db, contract)
            if cost_input is None:
                raise AppError(409, "contract_not_linked", "계약을 진단에 먼저 연결해 주세요")
            plan = plan_application(cost_input, await _confirmed_values(db, contract_id), body.exit)
        except AppError:
            await db.rollback()
            raise

        simulation = Simulation(
            id=uuid.uuid4(),
            diagnosis_id=contract.diagnosis_id,
            contract_id=contract_id,
            source="contract",
            inputs=plan.inputs(),
            break_even_sales=plan.after.break_even_sales,
            monthly_profit=plan.after.monthly_profit,
            affordable_rent=plan.affordable_rent,
            estimated_loss=plan.after.estimated_loss,
            assumptions=plan.assumptions,
            comparison=plan.comparison(),
            created_at=datetime.now(UTC),
        )
        db.add(simulation)
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        raise _database_error() from None

    return ContractApplication(
        before=plan.before,
        after=plan.after,
        term_changes=plan.term_changes,
        assumptions=plan.assumptions,
        simulation_id=simulation.id,
        exit=ContractExit(**plan.exit),
        created_at=simulation.created_at,
    )


# 분석 작업 (SCRUM-226)


class AnalysisCancelled(Exception):
    """작업 중에 계약이 processing이 아니게 됐다(취소·삭제). 결과를 저장하지 않는다."""


@dataclass(frozen=True)
class AnalysisFile:
    """업로드에서 받은 원본 하나. 내용은 로그에 남기지 않는다."""

    blob_key: str
    media_type: str
    data: bytes = field(repr=False)


@dataclass(frozen=True)
class AnalysisServices:
    """분석에 쓰는 외부 서비스. 운영은 Azure, 시험은 가짜를 넣는다."""

    ocr: OcrClient
    detector: PiiDetector
    llm: LlmClient
    # None이면 법령 확인을 실행하지 않는다.
    laws: LawServices | None = None


def _now() -> datetime:
    return datetime.now(UTC)


async def _write(session_factory: async_sessionmaker[AsyncSession], statement) -> int:
    """한 문장을 짧은 트랜잭션으로 실행한다. 외부 응답을 기다리는 동안 연결을 잡지 않는다."""
    async with session_factory() as db:
        result = await db.execute(statement)
        await db.commit()
        return result.rowcount


async def _delete_originals(
    session_factory: async_sessionmaker[AsyncSession],
    store: TempFileStore,
    contract_id: uuid.UUID,
    files: list[AnalysisFile],
) -> bool:
    """Blob 원본을 지우고 지운 파일 행을 갱신한다. 모두 지웠으면 True."""
    all_deleted = True
    for file in files:
        try:
            await store.delete(file.blob_key)
        except Exception as error:
            # 남은 원본은 blob_key가 남아 정리 작업(`purge_failed_originals`)이 다시 지운다.
            logger.error("계약서 원본 삭제 실패 error=%s", type(error).__name__)
            all_deleted = False
            continue
        await _write(
            session_factory,
            update(models.ContractFile)
            .where(
                models.ContractFile.contract_id == contract_id,
                models.ContractFile.blob_key == file.blob_key,
            )
            .values(blob_key=None, blob_deleted_at=_now()),
        )
    return all_deleted


async def _ocr_left(db: AsyncSession, contract_id: uuid.UUID) -> bool:
    """OCR을 시작했지만 보관분 삭제를 확인하지 못한 파일이 있는지."""
    left = await db.scalar(
        select(func.count()).where(
            models.ContractFile.contract_id == contract_id,
            models.ContractFile.ocr_started_at.is_not(None),
            models.ContractFile.ocr_deleted_at.is_(None),
        )
    )
    return bool(left)


def _term_rows(contract_id: uuid.UUID, terms: Mapping[str, Term]) -> list[dict[str, Any]]:
    rows = []
    for key in TERM_KEYS:
        term = terms[key]
        rows.append(
            {
                "contract_id": contract_id,
                "term_key": key,
                # 추출하지 못했으면 JSON null이 아니라 SQL NULL로 둔다(A17의 확인 취소와 같다).
                "extracted_value": null() if term.value is None else term.value,
                "evidence_text": None if term.evidence is None else term.evidence.text,
                "page_no": None if term.evidence is None else term.evidence.page,
                "confidence": term.confidence,
            }
        )
    return rows


def _finding_rows(contract_id: uuid.UUID, findings: list[Finding]) -> list[dict[str, Any]]:
    return [
        {
            "id": uuid.uuid4(),
            "contract_id": contract_id,
            "rule_id": finding.rule_id,
            "severity": finding.severity,
            "evidence_text": finding.evidence_text,
            "page_no": finding.page_no,
            "reason": finding.reason,
            "check_points": list(finding.check_points),
            # 수정 제안은 법률 확인 전이라 비운다(스펙 R5).
            "suggestion": None,
            "question": finding.question,
            "confidence": finding.confidence,
        }
        for finding in findings
    ]


def _judgments_json(judgments: Judgments | None) -> dict[str, Any] | None:
    """AI의 판정을 contracts.judgments 에 저장할 JSON으로. 판정을 실행하지 않았으면 None이다."""
    if judgments is None:
        return None
    return {
        "status": judgments.status,
        "items": [
            {
                "id": str(uuid.uuid4()),
                "page_no": item.page_no,
                "line_no": item.line_no,
                "evidence_text": item.evidence_text,
                "verdict": item.verdict,
                "phrase": item.phrase,
                "rule_id": item.rule_id,
                "severity": item.severity,
                "reason": item.reason,
                "check_points": list(item.check_points),
                "question": item.question,
                "laws": [
                    {
                        "law_name": law.law_name,
                        "article_no": law.article_no,
                        "title": law.title,
                        "effective_on": law.effective_date,
                        "source_url": law.source_url,
                        "plain": law.plain,
                    }
                    for law in item.laws
                ],
            }
            for item in judgments.items
        ],
    }


def _additional_check_rows(
    contract_id: uuid.UUID, items: tuple[AdditionalCheck, ...]
) -> list[dict[str, Any]]:
    return [
        {
            "id": uuid.uuid4(),
            "contract_id": contract_id,
            "page_no": item.page_no,
            "line_no": item.line_no,
            "evidence_text": item.evidence_text,
            "reason": item.reason,
            "check_points": list(item.check_points),
            "question": item.question,
            "laws": [
                {
                    "law_name": law.law_name,
                    "article_no": law.article_no,
                    "title": law.title,
                    "effective_on": law.effective_date,
                    "source_url": law.source_url,
                }
                for law in item.laws
            ],
        }
        for item in items
    ]


async def _finish(
    session_factory: async_sessionmaker[AsyncSession],
    contract_id: uuid.UUID,
    analysis: ContractAnalysis,
    blobs_deleted: bool,
) -> str | None:
    """결과와 상태를 한 트랜잭션으로 저장한다. 취소돼 0건이면 아무것도 남기지 않고 None."""
    async with session_factory() as db:
        all_deleted = blobs_deleted and not await _ocr_left(db, contract_id)
        succeeded = analysis.error_code is None and all_deleted
        now = _now()
        status = "needs_review" if succeeded else "failed"
        law_check = analysis.law_check if succeeded else None
        judgments = _judgments_json(analysis.judgments) if succeeded else None
        result = await db.execute(
            update(models.Contract)
            .where(models.Contract.id == contract_id, models.Contract.status == "processing")
            .values(
                status=status,
                step=None,
                # 분석은 됐어도 원본·OCR 보관분을 지우지 못하면 확인 단계로 넘기지 않는다.
                error_code=None if succeeded else analysis.error_code or "service_unavailable",
                original_deleted_at=now if all_deleted else None,
                law_check_status=None if law_check is None else law_check.status,
                judgments=judgments,
                updated_at=now,
            )
        )
        if result.rowcount == 0:
            await db.rollback()
            return None
        if succeeded:
            # SQL NULL(`null()`)은 여러 행 한 번에 넣기의 값으로 쓸 수 없어 행마다 넣는다(9행).
            for row in _term_rows(contract_id, analysis.terms):
                await db.execute(insert(models.ContractTerm).values(**row))
            if analysis.findings:
                await db.execute(
                    insert(models.ContractFinding), _finding_rows(contract_id, analysis.findings)
                )
            if law_check is not None and law_check.items:
                await db.execute(
                    insert(models.ContractAdditionalCheck),
                    _additional_check_rows(contract_id, law_check.items),
                )
        await db.commit()
        return status


async def run_analysis(
    session_factory: async_sessionmaker[AsyncSession],
    store: TempFileStore,
    services: AnalysisServices,
    contract_id: uuid.UUID,
    files: list[AnalysisFile],
) -> None:
    """올린 계약서를 OCR → 마스킹 → 조건 추출·위험 특약 → 원본 삭제 순으로 처리한다.

    파일을 OCR에 보내기 전, 단계를 바꿀 때, 결과를 저장할 때 계약이 `processing`인지 확인해,
    취소됐으면 남은 파일을 보내지 않고 다음 단계로도 가지 않으며 결과를 버린다.
    성공·실패·취소 모두 Blob 원본을 지우고, OCR 보관분은 `analyze_contract`가 지운다. 작업이
    중간에 취소되거나 죽으면(컨테이너 종료) 10분 뒤 실패 처리되고 정리 작업이 남은 것을 지운다.
    """
    processing = (models.Contract.id == contract_id, models.Contract.status == "processing")

    def file_row(index: int):
        return update(models.ContractFile).where(
            models.ContractFile.contract_id == contract_id,
            models.ContractFile.sort_order == index,
        )

    async def set_step(step: str) -> None:
        changed = await _write(
            session_factory,
            update(models.Contract).where(*processing).values(step=step, updated_at=_now()),
        )
        if not changed:
            raise AnalysisCancelled

    async def on_ocr_start(index: int) -> None:
        # 계약 행을 잠근 트랜잭션에서 시작을 기록한다. 삭제 요청이 먼저면 파일을 보내지 않고,
        # 기록이 먼저면 삭제 요청은 커밋을 기다리므로 삭제 처리가 이 기록을 본다.
        # `updated_at`은 바꾸지 않는다.
        async with session_factory() as db:
            active = await db.scalar(
                select(models.Contract.id).where(*processing).with_for_update(read=True)
            )
            if active is None:
                raise AnalysisCancelled
            result = await db.execute(file_row(index).values(ocr_started_at=_now()))
            if result.rowcount == 0:
                raise AnalysisCancelled
            await db.commit()

    async def on_result_id(index: int, result_id: str) -> None:
        await _write(session_factory, file_row(index).values(ocr_result_id=result_id))

    async def on_deleted(index: int, result_id: str) -> None:
        await _write(
            session_factory, file_row(index).values(ocr_result_id=None, ocr_deleted_at=_now())
        )

    try:
        analysis = await analyze_contract(
            [(file.media_type, file.data) for file in files],
            client=services.ocr,
            detector=services.detector,
            llm=services.llm,
            on_ocr_start=on_ocr_start,
            on_result_id=on_result_id,
            on_deleted=on_deleted,
            on_step=set_step,
            laws=services.laws,
        )
        await set_step("deletion")
    except AnalysisCancelled:
        await _delete_originals(session_factory, store, contract_id, files)
        logger.info("계약서 분석 취소 contract=%s", contract_id)
        return
    except Exception as error:
        # 원래 예외에는 계약서 조각이나 서비스 응답이 섞일 수 있어 형식 이름만 남긴다.
        logger.error("계약서 분석 오류 error=%s", type(error).__name__)
        analysis = ContractAnalysis(error_code="analysis_failed")

    blobs_deleted = await _delete_originals(session_factory, store, contract_id, files)
    status = await _finish(session_factory, contract_id, analysis, blobs_deleted)
    logger.info(
        "계약서 분석 종료 contract=%s status=%s error=%s",
        contract_id,
        status or "discarded",
        analysis.error_code,
    )
