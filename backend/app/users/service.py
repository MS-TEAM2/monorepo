"""내 계정 업무 규칙. A28 내 정보, A30 회원 탈퇴, A02 내 데이터 모두 삭제."""

import logging
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import service as auth_service
from app.auth.models import UserSession
from app.checklist.models import ChecklistRecord
from app.config import settings
from app.contracts import service as contracts_service
from app.contracts.models import Contract
from app.diagnoses.models import Diagnosis
from app.errors import AppError
from app.push import service as push_service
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
        terms_agreed=auth_service.is_terms_agreed(user.terms_version),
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
    체크리스트 기록은 원본 파일이 없어 바로 지운다.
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
    # 체크리스트 기록은 원본 파일이 없으므로 1단계에서 바로 지운다(테이블 정의서 10장).
    await db.execute(delete(ChecklistRecord).where(ChecklistRecord.user_id == user_id))
    # 푸시 토큰도 원본 파일이 없어 바로 지운다(F18·F19).
    await push_service.delete_user_devices(db, user_id)


async def purge_user_data(
    db: AsyncSession, store: TempFileStore, user_id: uuid.UUID, now: datetime
) -> bool:
    """삭제 요청한 자료를 지운다(10장 2·3단계). 다시 불러도 안전하다. 모두 지웠으면 True.

    계약의 원본과 기록은 `contracts.service.purge_canceling_contracts`가 지운다(A19와 같은
    규칙). 파일 행이 남은 계약은 RESTRICT 때문에 남고, 이 경우 False다.
    """
    contracts_done = await contracts_service.purge_canceling_contracts(
        db, store, Contract.user_id == user_id, now=now
    )
    # 계산은 CASCADE로, 남은 계약의 연결은 SET NULL로 풀린다.
    await db.execute(
        delete(Diagnosis).where(
            Diagnosis.user_id == user_id, Diagnosis.deletion_requested_at.is_not(None)
        )
    )
    await db.commit()
    return contracts_done


async def purge_pending_users(
    db: AsyncSession, store: TempFileStore, now: datetime, unconsented_retention: timedelta
) -> tuple[int, int]:
    """정리 작업. 탈퇴 요청 뒤 남은 사용자와 동의하지 않고 오래된 사용자를 지운다.

    동의하지 않은(`terms_version` NULL) 사용자는 `created_at`으로부터 `unconsented_retention`이
    지나면 탈퇴를 요청한 것으로 보고 같은 순서로 지운다(세션 등은 CASCADE). 동의 전에는 공급자
    식별값 외에 저장한 것이 없다. (지운 사용자 수, 남은 사용자 수)를 돌려준다. 남은 사용자는 다음
    실행이 이어서 지운다. 다시 불러도 안전하다.
    """
    stale = (
        await db.scalars(
            select(User.id).where(
                User.terms_version.is_(None),
                User.deletion_requested_at.is_(None),
                User.created_at <= now - unconsented_retention,
            )
        )
    ).all()
    for user_id in stale:
        await request_account_deletion(db, user_id, now)
    await db.commit()

    pending = (
        await db.scalars(select(User.id).where(User.deletion_requested_at.is_not(None)))
    ).all()
    await db.rollback()
    deleted = remaining = 0
    for user_id in pending:
        try:
            finished = await purge_account(db, store, user_id, now)
        except SQLAlchemyError:
            # 한 사용자의 실패가 나머지를 막지 않게 하고, 남은 것은 다음 실행이 이어서 지운다.
            await db.rollback()
            finished = False
        if finished:
            deleted += 1
        else:
            remaining += 1
    return deleted, remaining
