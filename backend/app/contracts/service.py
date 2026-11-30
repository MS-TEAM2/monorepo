"""계약서 업무 규칙. A16 조회와 A17 조건 확인을 구현했다.

A15는 SCRUM-142, 멈춘 작업 처리는 SCRUM-144, A18은 SCRUM-152, A19는 SCRUM-157에서 구현한다.
"""

import re
import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any, NoReturn

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, ValidationError
from sqlalchemy import delete, func, null, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts import models
from app.contracts.schemas import (
    ContractApplication,
    ContractDetailResponse,
    ContractFinding,
    ContractLaw,
    ContractTerm,
    ContractTermsUpdateRequest,
)
from app.diagnoses.models import Diagnosis, Simulation
from app.errors import AppError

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


async def create_contract() -> NoReturn:
    _not_implemented()


async def apply_contract() -> NoReturn:
    _not_implemented()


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
        rows = await db.execute(
            select(models.ContractTerm.term_key, models.ContractTerm.confirmed_value).where(
                models.ContractTerm.contract_id == contract_id,
                models.ContractTerm.confirmed_value.is_not(None),
            )
        )
        try:
            plan = plan_terms_update(contract.status, dict(rows.tuples().all()), body)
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
