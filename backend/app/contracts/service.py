"""계약서 업무 규칙. A16 조회, A17 조건 확인(SCRUM-143), A18 조건 반영(SCRUM-152)을 구현했다.

A15 업로드는 SCRUM-142, 분석 작업은 SCRUM-226, 멈춘 작업 처리는 SCRUM-144, A19는 SCRUM-157에서
구현한다.
"""

import asyncio
import logging
import re
import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, NoReturn

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, ValidationError
from sqlalchemy import delete, func, null, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.contracts import models
from app.contracts.calculations import MAX_PAGES, FileProblem, InspectedFile, inspect_files
from app.contracts.schemas import (
    ContractAcceptedResponse,
    ContractApplication,
    ContractApplyExit,
    ContractApplyRequest,
    ContractDetailResponse,
    ContractExit,
    ContractFinding,
    ContractLaw,
    ContractProfitSnapshot,
    ContractTerm,
    ContractTermChange,
    ContractTermsUpdateRequest,
)
from app.diagnoses.calculations import (
    ContractExitTerms,
    ExitInput,
    ProfitInput,
    calculate_profit,
    estimate_loss,
    supply_rent,
)
from app.diagnoses.models import Diagnosis, Simulation
from app.errors import AppError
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


def _not_implemented() -> NoReturn:
    raise AppError(503, "service_unavailable", "계약서 기능을 아직 사용할 수 없습니다")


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

    지우지 못한 원본은 `blob_key`가 남아 정리 작업(SCRUM-144)이 다시 지운다.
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


async def create_contract(
    db: AsyncSession,
    store: TempFileStore,
    user_id: uuid.UUID,
    files: list[bytes],
    consent_version: str | None,
    consented: bool,
    diagnosis_id: uuid.UUID | None,
) -> ContractAcceptedResponse:
    """A15. 검사를 모두 통과하면 계약과 파일 행을 저장하고 원본을 임시 저장소에 올린다.

    원본 키는 업로드 전에 DB에 기록한다(컨테이너가 중간에 종료돼도 정리 작업이 지울 수 있다).
    사용자당 처리 중 계약은 1개이며 유일 인덱스가 동시 업로드도 막는다.
    분석 작업은 SCRUM-226에서 시작한다.
    """
    check_consent(consent_version, consented)
    inspected = await _inspect(files)
    if not analysis_configured():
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

    logger.info("계약서 접수 files=%d pages=%d", len(files), sum(i.pages for i in inspected))
    return ContractAcceptedResponse(id=contract_id, status="processing", step="ocr")


async def delete_contract() -> NoReturn:
    _not_implemented()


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

    values = {}
    for term in body.terms:
        value = term.confirmed_value
        if value is not None and not VALUE_CHECKS[term.term_key](value):
            raise _invalid_term(term.term_key)
        values[term.term_key] = value

    merged = {k: v for k, v in {**confirmed, **values}.items() if v is not None}
    start, end = merged.get("start_date"), merged.get("end_date")
    if start is not None and end is not None and start >= end:
        raise _invalid_term("start_date")
    if body.complete and any(key not in merged for key in REQUIRED_TERMS):
        raise AppError(422, "terms_incomplete", "월세와 계약 시작일·종료일을 확인해 주세요")
    return TermsUpdate(values=values, status="confirmed" if body.complete else "needs_review")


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


async def _detail(db: AsyncSession, contract: models.Contract) -> ContractDetailResponse:
    analyzed = contract.status in ANALYZED
    return ContractDetailResponse(
        id=contract.id,
        diagnosis_id=await _linked_diagnosis(db, contract),
        status=contract.status,
        step=contract.step if contract.status == "processing" else None,
        original_deleted=contract.original_deleted_at is not None,
        # 처리 중과 실패에는 빈 배열이다.
        terms=await _terms(db, contract.id) if analyzed else [],
        findings=await _findings(db, contract.id) if analyzed else [],
        application=await _application(db, contract.id),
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
    """A16. 다른 사용자의 계약, 취소 중이거나 만료된 계약은 404다."""
    try:
        return await _detail(db, await _find(db, user_id, contract_id))
    except SQLAlchemyError:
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
