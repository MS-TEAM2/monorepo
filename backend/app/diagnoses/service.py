"""진단 업무 규칙. A09–A11 생성·목록·조회, A12 삭제, A13 손익 다시 계산."""

import asyncio
import base64
import hashlib
import logging
import uuid
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import delete, func, or_, select, tuple_, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from ai_core.ingest.licenses import SOURCES
from ai_core.predict import load_survival_model, predict_survival
from ai_core.survival.contract import (
    LocationHistory,
    SurvivalModel,
    SurvivalQuery,
    SurvivalResult,
    WindowHistory,
)
from ai_core.survival.features import (
    HistorySpec,
    candidate_radius,
    history_spec,
    location_history,
)
from app.config import settings
from app.contracts.models import Contract
from app.data_status.service import seoul_today
from app.db import side_session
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
from app.schemas import BulkDeleteResponse, unique_ids

# 진단은 생성 후 30일 보관한다.
DIAGNOSIS_TTL = timedelta(days=30)
# 생존 모델 해시 조회 전체(접속 포함)의 제한 시간. 측정한 값이 아니라 시작값이다.
MODEL_CHECK_TIMEOUT_SECONDS = 10

logger = logging.getLogger(__name__)


def _file_sha256(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


@dataclass(eq=False)
class VerifiedSurvivalModel:
    """`model_versions`에 해시가 등록된 파일일 때만 생존 모델을 읽는다 (SCRUM-214).

    `is_active`는 보지도 바꾸지도 않는다(지정은 배포 확인 뒤 `deploy.yml`이 한다).
    모델 파일은 읽는 것만으로 코드가 실행될 수 있어 대조를 통과하기 전에는 로드하지 않는다.
    배포한 파일은 실행 중에 바뀌지 않는다고 보고 해시를 낼 때와 로드할 때 따로 읽는다.

    DB를 조회하지 못하면 결론을 내지 않고 다음 `get`에서 다시 확인한다.
    """

    path: Path
    session_factory: async_sessionmaker[AsyncSession] | None
    _lock: asyncio.Lock = field(default_factory=asyncio.Lock, init=False)
    _attempts: int = field(default=0, init=False)
    _decided: bool = field(default=False, init=False)
    _model: SurvivalModel | None = field(default=None, init=False)
    _loaded_sha256: str | None = field(default=None, init=False)

    @property
    def loaded_sha256(self) -> str | None:
        """로드해 쓰고 있는 파일의 SHA-256. `/health`가 보여 준다. 확인을 새로 하지는 않는다."""
        return self._loaded_sha256

    async def get(self) -> SurvivalModel | None:
        """확인한 모델. 쓸 수 없는 파일이면 None, 아직 확인하지 못했으면 503이다.

        확인 전에 None을 주면 DB가 복구된 직후의 진단이 모델 없는 결과로 저장된다.
        """
        if not self._decided and not await self.check():
            raise _database_error()
        return self._model

    async def check(self) -> bool:
        """사용 여부를 정했으면 True, DB를 조회하지 못했으면 False."""
        attempts = self._attempts
        async with self._lock:
            # 기다리는 동안 끝난 확인의 결과를 함께 쓴다. 실패해도 차례로 다시 조회하지 않는다.
            if self._decided or attempts != self._attempts:
                return self._decided
            try:
                self._decided = await self._decide()
            finally:
                self._attempts += 1
            return self._decided

    async def _decide(self) -> bool:
        if not await asyncio.to_thread(self.path.exists):
            return True
        if self.session_factory is None:
            logger.warning("DB 주소가 없어 생존 모델을 쓰지 않습니다")
            return True
        digest = await asyncio.to_thread(_file_sha256, self.path)
        try:
            async with asyncio.timeout(MODEL_CHECK_TIMEOUT_SECONDS):
                async with self.session_factory() as db:
                    registered = await db.scalar(
                        select(ModelVersion.id).where(ModelVersion.artifact_sha256 == digest)
                    )
        except (SQLAlchemyError, OSError) as error:  # TimeoutError는 OSError다
            # 예외 메시지에는 접속 정보가 섞일 수 있어 종류만 남긴다.
            logger.warning("생존 모델의 등록 여부를 확인하지 못했습니다: %s", type(error).__name__)
            return False
        if registered is None:
            logger.warning("등록되지 않은 생존 모델 파일이라 쓰지 않습니다: sha256=%s", digest)
            return True
        self._model = await asyncio.to_thread(load_survival_model, self.path)
        self._loaded_sha256 = digest
        return True


async def delete_diagnosis(db: AsyncSession, user_id: UUID, diagnosis_id: UUID) -> bool:
    """A12. 진단을 삭제 요청으로 표시해 조회를 막고, 진단과 계산을 지운다.

    본인 소유 + 삭제 요청 없음 + 만료 전을 한 쿼리로 확인하고 어긋나면 404다. 요청을 기록하지
    못하면 503이다(테이블 정의서 10장 1단계). 지울 때 이 진단에 연결된 계약은 지우지 않고
    `diagnosis_id`만 NULL이 되며(FK SET NULL), 처리 중인 연결 계약도 취소하지 않는다. 계산은
    계약 반영 계산까지 FK CASCADE로 함께 지워진다. 모두 지웠으면 True(204), 남았으면
    False(202)이며 남은 것은 정리 작업(SCRUM-158)이 이어서 지운다.
    """
    try:
        requested = await db.scalar(
            update(Diagnosis)
            .where(Diagnosis.id == diagnosis_id, *_visible_to(user_id))
            .values(deletion_requested_at=func.now())
            .returning(Diagnosis.id)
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
        await db.execute(delete(Diagnosis).where(Diagnosis.id == diagnosis_id))
        await db.commit()
        return True
    except SQLAlchemyError:
        # 요청은 이미 기록돼 조회가 막혔다. 남은 삭제는 정리 작업이 이어서 한다.
        await db.rollback()
        logger.warning("진단 삭제를 끝내지 못해 정리 작업에 넘긴다")
        return False


async def delete_diagnoses(db: AsyncSession, user_id: UUID, ids: list[UUID]) -> BulkDeleteResponse:
    """A39. 고른 진단을 한꺼번에 삭제 요청으로 표시하고 지운다. 규칙은 A12와 같다.

    보이지 않는 진단(남의 것, 이미 지웠거나 삭제 요청·만료)은 오류 없이 `not_found_ids`에 넣는다.
    지우다 실패하면 요청이 기록된 진단 모두를 `deleting_ids`로 알리고 정리 작업에 넘긴다.
    """
    wanted = unique_ids(ids)
    try:
        requested = set(
            (
                await db.scalars(
                    update(Diagnosis)
                    .where(Diagnosis.id.in_(wanted), *_visible_to(user_id))
                    .values(deletion_requested_at=func.now())
                    .returning(Diagnosis.id)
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
        await db.execute(delete(Diagnosis).where(Diagnosis.id.in_(found)))
        await db.commit()
        return BulkDeleteResponse(deleted_ids=found, deleting_ids=[], not_found_ids=not_found)
    except SQLAlchemyError:
        # 요청은 이미 기록돼 조회가 막혔다. 남은 삭제는 정리 작업이 이어서 한다.
        await db.rollback()
        logger.warning("진단 선택 삭제를 끝내지 못해 정리 작업에 넘긴다")
        return BulkDeleteResponse(deleted_ids=[], deleting_ids=found, not_found_ids=not_found)


async def purge_diagnoses(db: AsyncSession, now: datetime) -> int:
    """정리 작업. 만료됐거나 삭제 요청 뒤 남은 진단을 지우고 지운 수를 돌려준다.

    계산은 CASCADE로 지워지고, 연결된 계약은 지우지 않고 `diagnosis_id`만 NULL이 된다(진단이
    만료돼도 계약은 자기 만료까지 남는다). 다시 불러도 안전하다.
    """
    result = await db.execute(
        delete(Diagnosis).where(
            or_(Diagnosis.expires_at <= now, Diagnosis.deletion_requested_at.is_not(None))
        )
    )
    await db.commit()
    return result.rowcount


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


@dataclass(frozen=True)
class _SpotData:
    """자리 이력을 세는 데 읽은 자료."""

    base_date: date
    candidates: list[dict]


async def _read_spot_data(
    db: AsyncSession, lat: float, lng: float, as_of: date, spec: HistorySpec
) -> _SpotData | None:
    """인허가 원천 중 하나라도 수집에 성공한 적이 없으면 None(이력 0건으로 세지 않는다).

    후보는 모델이 쓰는 일치 반경보다 넉넉한 반경으로 읽는다(`candidate_radius`).
    """
    base_date = await explore_service.all_licenses_base_date(db, list(SOURCES))
    if base_date is None:
        return None
    candidates = await explore_service.licenses_near(
        db, lat, lng, await asyncio.to_thread(candidate_radius, spec), licensed_before=as_of
    )
    return _SpotData(base_date, candidates)


async def _location_history(
    spot: _SpotData | None, lat: float, lng: float, as_of: date, spec: HistorySpec
) -> LocationHistory | WindowHistory | None:
    """모델 파일에 적힌 반경·창으로 센다. 값이 없는 옛 모델은 2m 전체 과거 셈이다."""
    if spot is None:
        return None
    return await asyncio.to_thread(location_history, spot.candidates, lat, lng, as_of, spec)


def _stores_basis(result: SurvivalResult, spot: _SpotData | None) -> date | None:
    """매장 자료가 결과에 쓰였을 때만 기준일을 밝힌다. 업종 기준선은 이 자료를 읽지 않는다."""
    if spot is None or not result.points or result.points[0].method != "logistic":
        return None
    return spot.base_date


async def create_diagnosis(
    db: AsyncSession, user_id: UUID, body: DiagnosisCreateRequest, model: SurvivalModel | None
) -> DiagnosisDetailResponse:
    """A09. 생존확률과 손익을 계산해 진단과 initial 계산을 한 트랜잭션으로 저장한다.

    결과를 저장해 모델이나 자료가 바뀌어도 당시 진단을 다시 볼 수 있게 한다.
    """
    now = datetime.now(UTC)
    as_of = seoul_today(now)
    area = _area(body.area_sqm)
    area_sqm = None if area is None else float(area)
    try:
        (category_id,) = await explore_service.requested_categories(db, [body.category_id])
        region = await explore_service.find_region(db, body.lat, body.lng)
        spot = None
        spec = await asyncio.to_thread(history_spec, model)
        # 자리 이력을 껐거나 모델·면적이 없으면 생존확률은 업종 기준선이라 매장을 읽지 않는다.
        use_history = settings.survival_location_history
        if use_history and region is not None and model is not None and area is not None:
            spot = await _read_spot_data(db, body.lat, body.lng, as_of, spec)
        # 추론하는 동안 트랜잭션과 DB 연결을 잡지 않는다.
        await db.rollback()
    except SQLAlchemyError:
        raise _database_error() from None
    if region is None:
        raise AppError(400, "out_of_service_area", "서비스 지역(서울) 밖입니다")

    history = await _location_history(spot, body.lat, body.lng, as_of, spec)
    result = await _predict(
        model,
        # 비용은 넘기지 않는다(월세를 바꿔도 생존확률은 같다).
        SurvivalQuery(
            category_id=category_id,
            lat=body.lat,
            lng=body.lng,
            as_of=as_of,
            dong_code=region.dong_code,
            area_sqm=area_sqm,
            location_history=history,
        ),
    )
    prediction = result.to_dict()
    # 쓰지 않은 자료는 null이다.
    data_basis = DataBasis(
        stores=_stores_basis(result, spot), commercial_quarter=None, population_quarter=None
    )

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
    # 전체 개수는 쪽과 관계없이 같은 값이어야 하므로 커서 조건을 걸지 않는다. 같은 문장의 열로
    # 함께 읽어 왕복을 줄인다(SCRUM-396). 바깥 쿼리와 같은 표를 쓰므로 상관 관계를 끈다.
    total_column = (
        select(func.count())
        .select_from(Diagnosis)
        .join(Region, Region.dong_code == Diagnosis.dong_code)
        .where(*_visible_to(user_id))
        .correlate(None)
        .scalar_subquery()
    )
    query = (
        select(
            Diagnosis.id,
            Diagnosis.address,
            Diagnosis.category_id,
            Region.dong_name,
            Diagnosis.created_at,
            Diagnosis.expires_at,
            total_column.label("total"),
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
        if rows:
            total = rows[0].total
        else:
            # 빈 쪽(목록이 비었거나 마지막 쪽을 지난 커서)에는 열을 읽을 행이 없어 따로 센다.
            total = await db.scalar(select(total_column))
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
        total=total,
    )


async def _first_row(db: AsyncSession, query):
    return (await db.execute(query)).one_or_none()


async def _all_rows(db: AsyncSession, query):
    return (await db.execute(query)).all()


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
        # 진단과 연결된 계약은 서로 독립이라 세션을 나눠 동시에 읽는다(SCRUM-399). 진단이 없으면
        # 계약 조회 결과는 버린다. 한쪽이 실패하면 다른 쪽을 취소하고 그 오류를 그대로 올린다.
        try:
            async with side_session(db) as side, asyncio.TaskGroup() as group:
                row_task = group.create_task(_first_row(db, query))
                contracts_task = group.create_task(_all_rows(side, contracts_query))
        except BaseExceptionGroup as failed:
            raise failed.exceptions[0] from None
        row = row_task.result()
        if row is None:
            raise _not_found()
        contracts = contracts_task.result()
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
