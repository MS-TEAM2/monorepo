"""진단 업무 규칙. A09–A11 생성·목록·조회, A13 손익 다시 계산. A12 삭제는 SCRUM-157에서 채운다."""

import asyncio
import base64
import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, NoReturn
from uuid import UUID

from sqlalchemy import func, select, tuple_
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from ai_core.predict import predict_survival
from ai_core.survival.contract import SurvivalModel, SurvivalQuery, SurvivalResult
from app.contracts.models import Contract
from app.data_status.service import seoul_today
from app.diagnoses.calculations import (
    ExitInput,
    LossResult,
    ProfitInput,
    ProfitResult,
    calculate_profit,
    estimate_loss,
)
from app.diagnoses.models import Diagnosis, ModelVersion, Simulation
from app.diagnoses.schemas import (
    DataBasis,
    DiagnosisContractSummary,
    DiagnosisCosts,
    DiagnosisCreateRequest,
    DiagnosisDetailResponse,
    DiagnosisListItem,
    DiagnosisListResponse,
    SimulationCreateRequest,
    SimulationResponse,
)
from app.errors import AppError
from app.explore import service as explore_service
from app.explore.models import Region

# 진단은 생성 후 30일 보관한다.
DIAGNOSIS_TTL = timedelta(days=30)


def _not_implemented() -> NoReturn:
    raise AppError(503, "service_unavailable", "진단 기능을 아직 사용할 수 없습니다")


async def delete_diagnosis() -> NoReturn:
    # 구현은 SCRUM-157에서 채운다.
    _not_implemented()


@dataclass(frozen=True)
class SimulationOutcome:
    """A13 한 번의 계산 결과. DB를 쓰지 않는 순수 값이다."""

    # 진단 입력에 덮어쓴 뒤의 전체 비용
    costs: dict[str, Any]
    profit: ProfitResult
    # 종료 조건이 없으면 None
    loss: LossResult | None
    # 요청의 종료 조건. 없으면 None
    exit: dict[str, Any] | None

    def inputs(self) -> dict[str, Any]:
        """`simulations.inputs`: costs, exit(없으면 null), applied_terms(A13은 항상 빈 배열)."""
        return {"costs": self.costs, "exit": self.exit, "applied_terms": []}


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


def _simulation_response(simulation: Simulation) -> SimulationResponse:
    return SimulationResponse(
        id=simulation.id,
        source=simulation.source,
        break_even_sales=simulation.break_even_sales,
        monthly_profit=simulation.monthly_profit,
        affordable_rent=simulation.affordable_rent,
        estimated_loss=simulation.estimated_loss,
        assumptions=simulation.assumptions,
    )


def compute_simulation(
    cost_input: Mapping[str, Any], body: SimulationCreateRequest
) -> SimulationOutcome:
    """진단의 저장된 비용에 `overrides`로 보낸 값만 덮어쓰고 손익과 예상 손실을 계산한다."""
    costs = dict(cost_input)
    if body.overrides is not None:
        costs.update(body.overrides.model_dump(exclude_unset=True))

    profit_input = _profit_input(costs)
    profit = calculate_profit(profit_input)

    exit_terms = None if body.exit is None else body.exit.model_dump()
    loss = None
    if exit_terms is not None:
        loss = estimate_loss(
            profit_input,
            key_money=costs["key_money"],
            facility_cost=costs["facility_cost"],
            exit_input=ExitInput(**exit_terms),
        )
    return SimulationOutcome(costs=costs, profit=profit, loss=loss, exit=exit_terms)


def _database_error() -> AppError:
    return AppError(503, "service_unavailable", "데이터베이스에 연결할 수 없습니다")


async def create_user_simulation(
    db: AsyncSession, user_id: UUID, diagnosis_id: UUID, body: SimulationCreateRequest
) -> SimulationResponse:
    """A13. 내 진단의 비용을 덮어써 손익을 다시 계산하고 `source='user'`로 저장한다.

    본인 소유 + 삭제 요청 없음 + 만료 전을 한 쿼리로 조회하고, 하나라도 어긋나면 404다.
    생존확률은 다시 계산하지 않는다.
    """
    try:
        row = (
            await db.execute(
                select(Diagnosis.cost_input).where(
                    Diagnosis.id == diagnosis_id, *_visible_to(user_id)
                )
            )
        ).first()
        if row is None:
            raise AppError(404, "not_found", "진단을 찾을 수 없습니다")

        outcome = compute_simulation(row.cost_input, body)
        assumptions = list(outcome.loss.assumptions) if outcome.loss is not None else []
        simulation = Simulation(
            diagnosis_id=diagnosis_id,
            source="user",
            inputs=outcome.inputs(),
            break_even_sales=outcome.profit.break_even_sales,
            monthly_profit=outcome.profit.monthly_profit,
            affordable_rent=outcome.profit.affordable_rent,
            estimated_loss=outcome.loss.estimated_loss if outcome.loss is not None else None,
            assumptions=assumptions,
            created_at=datetime.now(UTC),
        )
        db.add(simulation)
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        raise _database_error() from None

    return _simulation_response(simulation)


# A09–A11


def _visible_to(user_id: UUID):
    """사용자 자료의 조회 조건: 본인 소유 + 삭제 요청 없음 + 만료 전."""
    return (
        Diagnosis.user_id == user_id,
        Diagnosis.deletion_requested_at.is_(None),
        Diagnosis.expires_at > func.now(),
    )


def _not_found() -> AppError:
    return AppError(404, "not_found", "진단을 찾을 수 없습니다")


def _area(area_sqm: float | None) -> Decimal | None:
    """`area_sqm` 컬럼(소수 둘째 자리)에 맞춘다. 저장값, 추론 입력, 응답이 같아야 한다."""
    if area_sqm is None:
        return None
    return Decimal(str(area_sqm)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


async def _predict(model: SurvivalModel | None, query: SurvivalQuery) -> SurvivalResult:
    try:
        # 추론은 CPU 작업이라 그대로 부르면 이벤트 루프가 멈춘다.
        return await asyncio.to_thread(predict_survival, model, query)
    except ValueError:
        # 예외 메시지에는 입력값이 섞일 수 있어 전달하지 않는다.
        raise AppError(422, "validation_error", "진단할 수 없는 입력입니다") from None


async def create_diagnosis(
    db: AsyncSession, user_id: UUID, body: DiagnosisCreateRequest, model: SurvivalModel | None
) -> DiagnosisDetailResponse:
    """A09. 생존확률과 손익을 계산해 진단과 initial 계산을 한 트랜잭션으로 저장한다.

    결과를 저장해 모델이나 자료가 바뀌어도 당시 진단을 다시 볼 수 있게 한다.
    """
    try:
        (category_id,) = await explore_service.requested_categories(db, [body.category_id])
        region = await explore_service.find_region(db, body.lat, body.lng)
        # 추론하는 동안 트랜잭션과 DB 연결을 잡지 않는다.
        await db.rollback()
    except SQLAlchemyError:
        raise _database_error() from None
    if region is None:
        raise AppError(400, "out_of_service_area", "서비스 지역(서울) 밖입니다")

    now = datetime.now(UTC)
    area = _area(body.area_sqm)
    area_sqm = None if area is None else float(area)
    result = await _predict(
        model,
        # 비용은 넘기지 않는다(월세를 바꿔도 생존확률은 같다). 자리 이력 연결은 SCRUM-215.
        SurvivalQuery(
            category_id=category_id,
            lat=body.lat,
            lng=body.lng,
            as_of=seoul_today(now),
            dong_code=region.dong_code,
            area_sqm=area_sqm,
        ),
    )
    prediction = result.to_dict()
    # 지금은 기준일을 밝힐 자료를 읽지 않는다. 쓰지 않은 자료는 null이다.
    data_basis = DataBasis(stores=None, commercial_quarter=None, population_quarter=None)

    costs = body.costs.model_dump()
    profit = calculate_profit(_profit_input(costs))
    expires_at = now + DIAGNOSIS_TTL
    diagnosis = Diagnosis(
        id=uuid.uuid4(),
        user_id=user_id,
        address=body.address,
        location=func.ST_SetSRID(func.ST_MakePoint(body.lng, body.lat), 4326),
        dong_code=region.dong_code,
        category_id=category_id,
        area_sqm=area,
        cost_input=costs,
        survival_result=prediction["survival"],
        factors=prediction["factors"],
        data_basis=data_basis.model_dump(mode="json"),
        created_at=now,
        expires_at=expires_at,
    )
    simulation = Simulation(
        id=uuid.uuid4(),
        diagnosis_id=diagnosis.id,
        source="initial",
        inputs={"costs": costs, "exit": None, "applied_terms": []},
        break_even_sales=profit.break_even_sales,
        monthly_profit=profit.monthly_profit,
        affordable_rent=profit.affordable_rent,
        estimated_loss=None,
        assumptions=[],
        created_at=now,
    )
    try:
        if result.model_version is not None:
            # 등록하지 않은 모델 버전이면 NULL로 둔다.
            diagnosis.model_version_id = await db.scalar(
                select(ModelVersion.id).where(ModelVersion.name == result.model_version)
            )
        db.add(diagnosis)
        # 관계를 선언하지 않아 insert 순서가 보장되지 않으므로 진단을 먼저 보낸다.
        await db.flush()
        db.add(simulation)
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        raise _database_error() from None

    return DiagnosisDetailResponse(
        id=diagnosis.id,
        address=body.address,
        lat=body.lat,
        lng=body.lng,
        category_id=category_id,
        dong_code=region.dong_code,
        dong_name=region.dong_name,
        gu_name=region.gu_name,
        area_sqm=area_sqm,
        costs=DiagnosisCosts(**costs),
        survival=prediction["survival"],
        factors=prediction["factors"],
        simulation=_simulation_response(simulation),
        contracts=[],
        data_basis=data_basis,
        created_at=now,
        expires_at=expires_at,
    )


def encode_cursor(created_at: datetime, diagnosis_id: UUID) -> str:
    return base64.urlsafe_b64encode(f"{created_at.isoformat()}|{diagnosis_id}".encode()).decode()


def decode_cursor(cursor: str) -> tuple[datetime, UUID]:
    """`encode_cursor`로 만든 값이 아니면 422."""
    try:
        decoded = base64.urlsafe_b64decode(cursor.encode("ascii")).decode()
        created_text, id_text = decoded.split("|")
        created_at = datetime.fromisoformat(created_text)
        if created_at.tzinfo is None:
            raise ValueError("시간대가 없습니다")
        return created_at, UUID(id_text)
    except ValueError:
        # base64·문자 변환 오류도 ValueError다.
        raise AppError(422, "validation_error", "커서가 올바르지 않습니다") from None


async def list_diagnoses(
    db: AsyncSession, user_id: UUID, limit: int, cursor: str | None
) -> DiagnosisListResponse:
    """A10. `created_at` 내림차순, 같으면 `id` 내림차순. 마지막 쪽의 `next_cursor`는 null."""
    query = (
        select(
            Diagnosis.id,
            Diagnosis.address,
            Diagnosis.category_id,
            Region.dong_name,
            Diagnosis.created_at,
            Diagnosis.expires_at,
        )
        .join(Region, Region.dong_code == Diagnosis.dong_code)
        .where(*_visible_to(user_id))
        .order_by(Diagnosis.created_at.desc(), Diagnosis.id.desc())
        # 다음 쪽이 있는지 알려고 하나 더 읽는다.
        .limit(limit + 1)
    )
    if cursor is not None:
        query = query.where(tuple_(Diagnosis.created_at, Diagnosis.id) < decode_cursor(cursor))
    try:
        rows = (await db.execute(query)).all()
    except SQLAlchemyError:
        raise _database_error() from None

    page = rows[:limit]
    return DiagnosisListResponse(
        items=[
            DiagnosisListItem(
                id=row.id,
                address=row.address,
                category_id=row.category_id,
                dong_name=row.dong_name,
                created_at=row.created_at,
                expires_at=row.expires_at,
            )
            for row in page
        ],
        next_cursor=encode_cursor(page[-1].created_at, page[-1].id) if len(rows) > limit else None,
    )


async def get_diagnosis(
    db: AsyncSession, user_id: UUID, diagnosis_id: UUID
) -> DiagnosisDetailResponse:
    """A11. 저장한 결과와 initial 계산, 이 진단에 연결된 내 계약을 준다."""
    query = (
        select(
            Diagnosis,
            func.ST_Y(Diagnosis.location).label("lat"),
            func.ST_X(Diagnosis.location).label("lng"),
            Region.dong_name,
            Region.gu_name,
            Simulation,
        )
        .join(Region, Region.dong_code == Diagnosis.dong_code)
        # 슬라이더로 만든 user 계산은 넣지 않는다.
        .join(
            Simulation,
            (Simulation.diagnosis_id == Diagnosis.id) & (Simulation.source == "initial"),
        )
        .where(Diagnosis.id == diagnosis_id, *_visible_to(user_id))
    )
    contracts_query = (
        select(Contract.id, Contract.status, Contract.created_at)
        .where(
            Contract.diagnosis_id == diagnosis_id,
            Contract.user_id == user_id,
            Contract.status != "canceling",
            Contract.expires_at > func.now(),
        )
        .order_by(Contract.created_at.desc(), Contract.id.desc())
    )
    try:
        row = (await db.execute(query)).one_or_none()
        if row is None:
            raise _not_found()
        contracts = (await db.execute(contracts_query)).all()
    except SQLAlchemyError:
        raise _database_error() from None

    diagnosis = row.Diagnosis
    return DiagnosisDetailResponse(
        id=diagnosis.id,
        address=diagnosis.address,
        lat=row.lat,
        lng=row.lng,
        category_id=diagnosis.category_id,
        dong_code=diagnosis.dong_code,
        dong_name=row.dong_name,
        gu_name=row.gu_name,
        area_sqm=None if diagnosis.area_sqm is None else float(diagnosis.area_sqm),
        costs=DiagnosisCosts(**diagnosis.cost_input),
        survival=diagnosis.survival_result,
        factors=diagnosis.factors,
        simulation=_simulation_response(row.Simulation),
        contracts=[
            DiagnosisContractSummary(id=c.id, status=c.status, created_at=c.created_at)
            for c in contracts
        ],
        data_basis=diagnosis.data_basis,
        created_at=diagnosis.created_at,
        expires_at=diagnosis.expires_at,
    )
