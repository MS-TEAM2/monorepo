"""푸시 알림 업무 규칙. A43~A46 기기·설정과 Expo Push 발송.

iPhone 앱의 Expo 푸시 토큰만 다룬다. 알림에는 고정 문구와 종류(계약서 결과, 정기 알림)·계약 ID만
담고 계약서 내용이나 이동할 주소는 담지 않는다. 토큰은 로그에 남기지 않는다. 발송이 실패해도
계약 분석 결과나 정리 작업을 막지 않는다.
"""

import logging
import uuid
from datetime import UTC, datetime
from typing import Any

import httpx2
from sqlalchemy import case, delete, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import settings
from app.contracts.models import Contract
from app.contracts.service import STUCK_AFTER
from app.errors import AppError
from app.push import constants
from app.push.models import PushDevice
from app.push.schemas import PushSettingsResponse
from app.users.models import User

logger = logging.getLogger(__name__)

COMPLETED_STATUSES = ("needs_review", "confirmed")


def _unavailable() -> AppError:
    return AppError(503, "service_unavailable", "데이터베이스를 사용할 수 없습니다")


async def register_device(db: AsyncSession, user_id: uuid.UUID, token: str, platform: str) -> None:
    """A43. 토큰을 등록한다. 이미 있으면 소유 사용자와 갱신 시각만 바꾼다.

    다른 사용자가 쓰던 토큰이면(한 기기에서 계정을 바꿔 로그인) 새 사용자로 옮기고 정기 알림은
    기본값(켬)으로 되돌린다. 같은 사용자의 정기 알림 설정은 그대로 둔다.
    """
    now = datetime.now(UTC)
    insertion = insert(PushDevice).values(
        user_id=user_id,
        expo_token=token,
        platform=platform,
        hourly_reminder=True,
        created_at=now,
        updated_at=now,
    )
    statement = insertion.on_conflict_do_update(
        index_elements=[PushDevice.expo_token],
        set_={
            "user_id": insertion.excluded.user_id,
            "updated_at": now,
            "hourly_reminder": case(
                (PushDevice.user_id == insertion.excluded.user_id, PushDevice.hourly_reminder),
                else_=True,
            ),
        },
    )
    try:
        await db.execute(statement)
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        raise _unavailable() from None


async def unregister_device(db: AsyncSession, user_id: uuid.UUID, token: str) -> None:
    """A44. 내 토큰을 지운다. 없거나 다른 사용자의 토큰이어도 같은 결과다(204)."""
    try:
        await db.execute(
            delete(PushDevice).where(PushDevice.user_id == user_id, PushDevice.expo_token == token)
        )
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        raise _unavailable() from None


async def delete_user_devices(db: AsyncSession, user_id: uuid.UUID) -> None:
    """내 데이터 모두 삭제(A02)와 회원 탈퇴(A30)가 쓴다. 커밋은 부르는 쪽이 한다."""
    await db.execute(delete(PushDevice).where(PushDevice.user_id == user_id))


async def get_settings(db: AsyncSession, user_id: uuid.UUID) -> PushSettingsResponse:
    """A45. 등록한 기기가 하나라도 있으면 registered, 정기 알림은 하나라도 켜져 있으면 true."""
    try:
        rows = (
            (
                await db.execute(
                    select(PushDevice.hourly_reminder).where(PushDevice.user_id == user_id)
                )
            )
            .scalars()
            .all()
        )
    except SQLAlchemyError:
        raise _unavailable() from None
    return PushSettingsResponse(registered=bool(rows), hourly_reminder=any(rows))


async def set_hourly_reminder(
    db: AsyncSession, user_id: uuid.UUID, enabled: bool
) -> PushSettingsResponse:
    """A46. 내 모든 기기의 정기 알림을 켜거나 끈다. 등록한 기기가 없으면 404다."""
    try:
        result = await db.execute(
            update(PushDevice)
            .where(PushDevice.user_id == user_id)
            .values(hourly_reminder=enabled, updated_at=datetime.now(UTC))
        )
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        raise _unavailable() from None
    if result.rowcount == 0:
        raise AppError(404, "not_found", "푸시를 받을 기기가 등록돼 있지 않습니다")
    return PushSettingsResponse(registered=True, hourly_reminder=enabled)


def open_http_client() -> httpx2.AsyncClient:
    """Expo Push API를 부를 HTTP 클라이언트. `async with`로 연다."""
    return httpx2.AsyncClient(timeout=constants.EXPO_TIMEOUT_SECONDS)


def _message(token: str, text: tuple[str, str], data: dict[str, Any]) -> dict[str, Any]:
    title, body = text
    return {"to": token, "title": title, "body": body, "data": data, "sound": "default"}


async def _send(http: httpx2.AsyncClient, messages: list[dict[str, Any]]) -> list[str]:
    """Expo Push API로 보내고, 등록이 해제된 토큰(DeviceNotRegistered)을 돌려준다.

    100개씩 나눠 보낸다. 한 묶음이 실패하면 그 묶음만 건너뛰고 계속한다. 로그에는 개수만 남긴다.
    """
    headers = {"Accept": "application/json"}
    if settings.expo_access_token is not None:
        headers["Authorization"] = f"Bearer {settings.expo_access_token.get_secret_value()}"
    unregistered: list[str] = []
    failed = 0
    for start in range(0, len(messages), constants.EXPO_BATCH_SIZE):
        batch = messages[start : start + constants.EXPO_BATCH_SIZE]
        try:
            response = await http.post(
                constants.EXPO_PUSH_URL,
                json=batch,
                headers=headers,
                timeout=constants.EXPO_TIMEOUT_SECONDS,
            )
            response.raise_for_status()
            tickets = response.json()["data"]
        except (httpx2.HTTPError, ValueError, KeyError, TypeError) as error:
            failed += len(batch)
            logger.warning("푸시 발송 실패 error=%s", type(error).__name__)
            continue
        for message, ticket in zip(batch, tickets, strict=False):
            if not isinstance(ticket, dict) or ticket.get("status") != "error":
                continue
            details = ticket.get("details")
            if isinstance(details, dict) and details.get("error") == "DeviceNotRegistered":
                unregistered.append(message["to"])
            else:
                failed += 1
    if failed:
        logger.warning("푸시 발송 실패 건수=%d", failed)
    return unregistered


async def _drop_tokens(
    session_factory: async_sessionmaker[AsyncSession], tokens: list[str]
) -> None:
    async with session_factory() as db:
        await db.execute(delete(PushDevice).where(PushDevice.expo_token.in_(tokens)))
        await db.commit()


async def notify_contract_result(
    session_factory: async_sessionmaker[AsyncSession],
    http: httpx2.AsyncClient,
    contract_id: uuid.UUID,
) -> None:
    """계약 분석이 끝났거나 실패했을 때 그 계약의 사용자에게 알린다(F18).

    계약이 처리 중이거나 취소·삭제 중이면 보내지 않는다. 사용자의 기기가 없으면 아무것도 하지
    않는다. 어떤 오류도 호출한 쪽(분석 작업, 정리 작업)으로 올리지 않는다.
    """
    try:
        async with session_factory() as db:
            row = (
                await db.execute(
                    select(Contract.user_id, Contract.status)
                    .join(User, User.id == Contract.user_id)
                    .where(Contract.id == contract_id, User.deletion_requested_at.is_(None))
                )
            ).one_or_none()
            if row is None:
                return
            user_id, status = row
            if status in COMPLETED_STATUSES:
                text, result = constants.CONTRACT_COMPLETED, "completed"
            elif status == "failed":
                text, result = constants.CONTRACT_FAILED, "failed"
            else:
                return
            tokens = (
                (
                    await db.execute(
                        select(PushDevice.expo_token).where(PushDevice.user_id == user_id)
                    )
                )
                .scalars()
                .all()
            )
        if not tokens:
            return
        data = {
            "kind": constants.KIND_CONTRACT_RESULT,
            "contract_id": str(contract_id),
            "result": result,
        }
        unregistered = await _send(http, [_message(token, text, data) for token in tokens])
        if unregistered:
            await _drop_tokens(session_factory, unregistered)
    except (SQLAlchemyError, httpx2.HTTPError) as error:
        logger.warning("계약서 결과 알림 실패 error=%s", type(error).__name__)


async def stuck_contract_ids(db: AsyncSession, now: datetime) -> list[uuid.UUID]:
    """10분 넘게 멈춘 처리 중 계약. 실패 처리하기 전에 불러 두었다가 알림에 쓴다."""
    return list(
        (
            await db.execute(
                select(Contract.id).where(
                    Contract.status == "processing", Contract.updated_at <= now - STUCK_AFTER
                )
            )
        )
        .scalars()
        .all()
    )


async def send_hourly_reminders(
    session_factory: async_sessionmaker[AsyncSession],
    http: httpx2.AsyncClient,
    now: datetime,
) -> int:
    """정기 알림(F19)을 켠 기기에 그 시각의 홍보 문구를 보내고 보낸 수를 돌려준다.

    한국 시간 9시부터 20시까지만 보낸다. 같은 시각에 다시 실행돼도 두 번 보내지 않도록, 이번
    시각에 보내지 않은 기기를 `last_reminder_at` 갱신과 함께 한 번에 골라 낸 뒤 보낸다. 발송에
    실패하면 다음 시각까지 다시 보내지 않는다.
    """
    local = now.astimezone(constants.KST)
    if not constants.REMINDER_FIRST_HOUR <= local.hour <= constants.REMINDER_LAST_HOUR:
        return 0
    hour_start = local.replace(minute=0, second=0, microsecond=0)
    agreed_users = select(User.id).where(
        User.deletion_requested_at.is_(None), User.terms_version.is_not(None)
    )
    async with session_factory() as db:
        tokens = (
            (
                await db.execute(
                    update(PushDevice)
                    .where(
                        PushDevice.hourly_reminder.is_(True),
                        PushDevice.user_id.in_(agreed_users),
                        or_(
                            PushDevice.last_reminder_at.is_(None),
                            PushDevice.last_reminder_at < hour_start,
                        ),
                    )
                    .values(last_reminder_at=now)
                    .returning(PushDevice.expo_token)
                )
            )
            .scalars()
            .all()
        )
        await db.commit()
    if not tokens:
        return 0
    title, body, topic = constants.HOURLY_REMINDERS[local.hour]
    data = {"kind": constants.KIND_HOURLY_REMINDER, "topic": topic}
    unregistered = await _send(http, [_message(token, (title, body), data) for token in tokens])
    if unregistered:
        await _drop_tokens(session_factory, unregistered)
    return len(tokens)
