"""정기 푸시 알림 작업(F19). 스케줄러(Container Apps Job)가 매시 정각에 한 번 실행하고 끝난다.

    uv run python -m app.jobs.reminder        # DATABASE_URL 필요

정기 알림을 켠 iPhone에 "사장님, 창업하실 시간입니다~"를 보낸다. 한국 시간 9시부터 20시까지만
보내고 그 밖의 시각에 실행되면 아무것도 하지 않는다. 같은 시각에 다시 실행해도 두 번 보내지
않는다. 로그와 출력에는 보낸 개수만 남기고 사용자 ID와 토큰은 남기지 않는다.

배포는 AX 담당 승인 뒤 Container Apps 예약 작업으로 만든다(cron `0 * * * *`, UTC 기준으로 한국
시간 9~20시에 해당하는 `0 0-11 * * *`을 써도 된다).
"""

import asyncio
import logging
import sys
from datetime import UTC, datetime

import httpx2
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import settings
from app.db import create_engine, create_session_factory
from app.push import service as push_service

logger = logging.getLogger(__name__)


async def run_reminder(
    session_factory: async_sessionmaker[AsyncSession],
    http: httpx2.AsyncClient,
    now: datetime | None = None,
) -> int:
    """정기 알림을 보내고 보낸 기기 수를 돌려준다."""
    sent = await push_service.send_hourly_reminders(session_factory, http, now or datetime.now(UTC))
    logger.info("정기 알림 발송 count=%d", sent)
    return sent


async def run() -> int:
    if not settings.database_url:
        raise RuntimeError("DATABASE_URL이 없습니다")
    engine = create_engine(settings.database_url)
    try:
        async with push_service.open_http_client() as http:
            return await run_reminder(create_session_factory(engine), http)
    finally:
        await engine.dispose()


def main() -> int:
    logging.basicConfig(level=logging.INFO)
    try:
        sent = asyncio.run(run())
    except Exception as error:  # 접속 정보가 섞일 수 있어 종류만 출력한다.
        sys.stdout.write(f"reminder_failed {type(error).__name__}\n")
        return 1
    sys.stdout.write(f'{{"reminders_sent": {sent}}}\n')
    return 0


if __name__ == "__main__":
    sys.exit(main())
