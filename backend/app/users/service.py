"""내 계정 업무 규칙. A28 내 정보, A30 회원 탈퇴, A02 내 데이터 모두 삭제."""

import logging
import uuid
from datetime import UTC, datetime

from sqlalchemy import delete, exists, func, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.models import UserSession
from app.config import settings
from app.contracts.models import Contract, ContractFile
from app.diagnoses.models import Diagnosis
from app.errors import AppError
from app.storage import TempFileStore
from app.users.models import User
from app.users.schemas import MeResponse

logger = logging.getLogger(__name__)


async def get_me(db: AsyncSession, user_id: uuid.UUID) -> MeResponse:
    try:
        user = (
            await db.execute(
                select(User.provider, User.terms_version, User.created_at).where(
                    User.id == user_id, User.deletion_requested_at.is_(None)
                )
            )
        ).one_or_none()
    except SQLAlchemyError:
        # 원래 예외에는 접속 정보나 쿼리 값이 섞일 수 있어 연결을 끊는다.
        raise AppError(503, "service_unavailable", "데이터베이스를 사용할 수 없습니다") from None
    if user is None:
        # 인증한 뒤에 탈퇴한 경우다.
        raise AppError(401, "unauthorized", "로그인이 만료됐습니다", {"WWW-Authenticate": "Bearer"})
    return MeResponse(
        id=user_id,
        provider=user.provider,
        # 설정 목록의 마지막 값이 현재 약관 버전이다.
        terms_agreed=user.terms_version == settings.terms_versions[-1],
        created_at=user.created_at,
    )


async def agree_terms(db: AsyncSession, user_id: uuid.UUID, terms_version: str) -> MeResponse:
    """A34. 현재 약관 버전의 동의를 기록하고 내 정보를 돌려준다.

    같은 버전에 이미 동의했으면 바꾸지 않아 처음 동의 시각이 남는다. 그 사이에 탈퇴를 요청한
    사용자는 바꾸지 않고, 이어지는 조회가 401을 준다.
    """
    if terms_version != settings.terms_versions[-1]:
        raise AppError(422, "terms_outdated", "약관이 바뀌었습니다. 다시 확인해 주세요")
    try:
        await db.execute(
            update(User)
            .where(
                User.id == user_id,
                User.deletion_requested_at.is_(None),
                User.terms_version.is_distinct_from(terms_version),
            )
            .values(terms_version=terms_version, terms_agreed_at=datetime.now(UTC))
        )
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        raise AppError(503, "service_unavailable", "데이터베이스를 사용할 수 없습니다") from None
    return await get_me(db, user_id)


async def delete_me(db: AsyncSession, store: TempFileStore, user_id: uuid.UUID) -> bool:
    """A30. 모든 토큰을 즉시 막고 내 자료와 사용자 정보를 지운다.

    먼저 탈퇴 요청을 기록해 토큰을 막고(실패하면 503), 그 뒤에 실제로 지운다. 사용자까지
    지웠으면 True(204), 남았으면 False(202)이며 남은 것은 정리 작업이 `purge_account`로 다시
    지운다.
    """
    now = datetime.now(UTC)
    try:
        await request_account_deletion(db, user_id, now)
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        raise AppError(503, "service_unavailable", "탈퇴 요청을 기록하지 못했습니다") from None
    try:
        return await purge_account(db, store, user_id, now)
    except SQLAlchemyError:
        # 요청은 이미 기록돼 토큰이 막혔다. 남은 삭제는 정리 작업이 이어서 한다.
        await db.rollback()
        logger.warning("회원 탈퇴 삭제를 끝내지 못해 정리 작업에 넘긴다")
        return False


async def request_account_deletion(db: AsyncSession, user_id: uuid.UUID, now: datetime) -> None:
    """탈퇴 요청을 기록한다(테이블 정의서 10장 1단계). 커밋은 부르는 쪽이 한다.

    사용자의 탈퇴 요청 시각만으로도 모든 토큰이 막히지만, 10장대로 모든 세션의 폐기 시각도
    남긴다. 이미 요청했으면 처음 시각을 그대로 둔다.
    """
    await db.execute(
        update(User)
        .where(User.id == user_id, User.deletion_requested_at.is_(None))
        .values(deletion_requested_at=now)
    )
    await db.execute(
        update(UserSession)
        .where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    await request_user_data_deletion(db, user_id, now)


async def purge_account(
    db: AsyncSession, store: TempFileStore, user_id: uuid.UUID, now: datetime
) -> bool:
    """탈퇴 요청한 사용자의 자료를 지우고, 남은 것이 없으면 사용자까지 지운다(10장 2·3단계).

    다시 불러도 안전하다. 사용자를 지웠거나 이미 없으면 True. 세션과 로그인 요청은 CASCADE로
    함께 지워진다. 파일 행이 남은 계약이 있으면 RESTRICT 때문에 사용자를 남긴다.
    """
    if not await purge_user_data(db, store, user_id, now):
        return False
    await db.execute(
        delete(User).where(User.id == user_id, User.deletion_requested_at.is_not(None))
    )
    await db.commit()
    return True


async def delete_my_data(db: AsyncSession, store: TempFileStore, user_id: uuid.UUID) -> bool:
    """A02. 계정과 로그인은 두고 내 진단·계산·계약과 남은 원본을 지운다.

    먼저 삭제 요청을 기록해 조회를 막고(실패하면 503), 그 뒤에 실제로 지운다. 모두 지웠으면
    True(204), 남았으면 False(202)이며 남은 것은 정리 작업이 다시 지운다. 저장한 자리(P1)는
    테이블이 아직 없다.
    """
    now = datetime.now(UTC)
    try:
        await request_user_data_deletion(db, user_id, now)
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        raise AppError(503, "service_unavailable", "삭제 요청을 기록하지 못했습니다") from None
    try:
        return await purge_user_data(db, store, user_id, now)
    except SQLAlchemyError:
        # 요청은 이미 기록돼 조회가 막혔다. 남은 삭제는 정리 작업이 이어서 한다.
        await db.rollback()
        logger.warning("내 데이터 삭제를 끝내지 못해 정리 작업에 넘긴다")
        return False


async def request_user_data_deletion(db: AsyncSession, user_id: uuid.UUID, now: datetime) -> None:
    """삭제 요청을 기록한다(테이블 정의서 10장 1단계). 커밋은 부르는 쪽이 한다.

    진단은 삭제 요청 시각으로, 계약은 canceling으로 바로 조회되지 않게 한다. 처리 중인 분석은
    `WHERE status = 'processing'` 조건으로 결과를 저장하므로 canceling이 되면 결과를 버린다.
    """
    await db.execute(
        update(Diagnosis)
        .where(Diagnosis.user_id == user_id, Diagnosis.deletion_requested_at.is_(None))
        .values(deletion_requested_at=now)
    )
    await db.execute(
        update(Contract)
        .where(Contract.user_id == user_id, Contract.status != "canceling")
        .values(status="canceling", updated_at=now)
    )


async def purge_user_data(
    db: AsyncSession, store: TempFileStore, user_id: uuid.UUID, now: datetime
) -> bool:
    """삭제 요청한 자료를 지운다(10장 2·3단계). 다시 불러도 안전하다. 모두 지웠으면 True.

    원본을 지우는 동안에는 트랜잭션을 잡지 않는다. 파일 행은 Blob과 OCR 보관분을 모두 지운
    뒤에만 지우고, 파일 행이 남은 계약은 RESTRICT 때문에 남긴다. OCR 보관분 삭제는 아직 OCR
    클라이언트가 없어 정리 작업(SCRUM-144·158)이 맡는다.
    """
    files = (
        await db.execute(
            select(
                ContractFile.id,
                ContractFile.blob_key,
                ContractFile.ocr_started_at,
                ContractFile.ocr_deleted_at,
            )
            .join(Contract, Contract.id == ContractFile.contract_id)
            .where(Contract.user_id == user_id, Contract.status == "canceling")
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
            update(ContractFile)
            .where(ContractFile.id.in_(blob_deleted))
            .values(blob_key=None, blob_deleted_at=now)
        )
    if finished:
        await db.execute(delete(ContractFile).where(ContractFile.id.in_(finished)))
    has_files = exists().where(ContractFile.contract_id == Contract.id).correlate(Contract)
    # 조건·위험 결과·이 계약으로 만든 계산은 CASCADE로 함께 지워진다.
    await db.execute(
        delete(Contract).where(
            Contract.user_id == user_id, Contract.status == "canceling", ~has_files
        )
    )
    # 계산은 CASCADE로, 남은 계약의 연결은 SET NULL로 풀린다.
    await db.execute(
        delete(Diagnosis).where(
            Diagnosis.user_id == user_id, Diagnosis.deletion_requested_at.is_not(None)
        )
    )
    remaining = await db.scalar(
        select(func.count())
        .select_from(Contract)
        .where(Contract.user_id == user_id, Contract.status == "canceling")
    )
    await db.commit()
    return remaining == 0
