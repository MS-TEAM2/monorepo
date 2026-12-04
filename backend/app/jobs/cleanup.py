"""정리 작업. 스케줄러(Container Apps Job)가 한 번 실행하고 끝나는 명령이다.

    uv run python -m app.jobs.cleanup        # DATABASE_URL 필요

지우는 것(순서대로):

1. 만료된 세션과 로그인 요청. 세션이 만료돼도 사용자 자료는 지우지 않는다.
2. 만료됐거나 삭제 요청 뒤 남은 진단. 연결된 계약은 남기고 연결만 푼다.
3. 10분 넘게 멈춘 처리 중 계약을 실패(`timeout`)로 바꾼다.
4. 결과 ID 없이 OCR 시작만 기록되고 24시간이 지난 파일을 삭제된 것으로 기록한다.
5. 실패·취소 중인 계약에 남은 OCR 보관분을 결과 ID로 삭제한다. OCR 서비스 주소
   (`AZURE_DOCINTEL_ENDPOINT`)가 없으면 건너뛴다.
6. 만료된 계약을 취소하고, 취소 중인 모든 계약의 원본과 기록을 지운다.
7. 실패한 계약에 남은 Blob 원본을 지우고 원본·OCR 보관분이 모두 지워진 계약에 삭제 시각을 남긴다.
8. 탈퇴 요청 뒤 남은 사용자와 동의하지 않고 오래된 사용자를 지운다.

단계마다 새 세션과 짧은 트랜잭션으로 실행하고, 한 단계가 실패해도 다음 단계는 계속한다. 실패하면
종료 코드가 1이다. 다시 실행해도 안전하고 실패한 삭제는 다음 실행이 이어서 한다. OCR 서비스에
연결하지 못하면 결과 ID가 있는 OCR 보관분이 남은 계약은 남는다(서비스는 분석이 끝난 뒤 24시간
뒤에 자동으로 지운다).
로그와 출력에는 개수만 남기고 사용자·계약 ID, 주소, 예외 메시지는 남기지 않는다.
"""

import asyncio
import json
import logging
import sys
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from ai_core.contract.ocr import OcrClient
from app.auth import service as auth_service
from app.config import settings
from app.contracts import service as contracts_service
from app.db import create_engine, create_session_factory
from app.diagnoses import service as diagnoses_service
from app.push import service as push_service
from app.storage import TempFileStore, open_temp_file_store
from app.users import service as users_service

logger = logging.getLogger(__name__)


@dataclass
class CleanupReport:
    """단계별 개수와 실패한 단계 이름. 개인정보를 담지 않는다."""

    counts: dict[str, int] = field(default_factory=dict)
    failed: list[str] = field(default_factory=list)

    def to_json(self) -> str:
        return json.dumps({"counts": self.counts, "failed": self.failed}, sort_keys=True)


# 단계는 (db) -> {개수 이름: 값}을 돌려주는 함수다.
Step = Callable[[AsyncSession], Awaitable[dict[str, int]]]


def build_steps(
    store: TempFileStore,
    now: datetime,
    unconsented_retention: timedelta,
    ocr: OcrClient | None = None,
    notify: Callable[[uuid.UUID], Awaitable[None]] | None = None,
) -> list[tuple[str, Step]]:
    async def logins(db: AsyncSession) -> dict[str, int]:
        sessions, attempts = await auth_service.purge_expired_logins(db, now)
        return {"sessions_deleted": sessions, "login_attempts_deleted": attempts}

    async def diagnoses(db: AsyncSession) -> dict[str, int]:
        return {"diagnoses_deleted": await diagnoses_service.purge_diagnoses(db, now)}

    async def stuck_contracts(db: AsyncSession) -> dict[str, int]:
        # 푸시 알림(F18)을 보내려면 실패 처리하기 전에 대상을 알아 둔다.
        stuck = await push_service.stuck_contract_ids(db, now) if notify else []
        failed = await contracts_service.fail_stuck_contracts(db, now)
        for contract_id in stuck:
            # 그 사이 분석이 끝났거나 취소됐으면 `notify`가 상태를 보고 보내지 않는다.
            await notify(contract_id)  # type: ignore[misc]
        return {"contracts_failed_stuck": failed}

    async def unidentified_ocr(db: AsyncSession) -> dict[str, int]:
        return {"ocr_without_id_closed": await contracts_service.close_unidentified_ocr(db, now)}

    async def ocr_leftovers(db: AsyncSession) -> dict[str, int]:
        if ocr is None:
            return {"ocr_leftovers_skipped": 1}
        deleted, remaining = await contracts_service.purge_ocr_leftovers(db, ocr, now)
        return {"ocr_leftovers_deleted": deleted, "ocr_leftovers_remaining": remaining}

    async def contracts(db: AsyncSession) -> dict[str, int]:
        expired = await contracts_service.expire_contracts(db, now)
        remaining = await contracts_service.purge_all_canceling_contracts(db, store, now)
        return {"contracts_expired": expired, "contracts_remaining": remaining}

    async def failed_originals(db: AsyncSession) -> dict[str, int]:
        remaining = await contracts_service.purge_failed_originals(db, store, now)
        return {"failed_originals_remaining": remaining}

    async def users(db: AsyncSession) -> dict[str, int]:
        deleted, remaining = await users_service.purge_pending_users(
            db, store, now, unconsented_retention
        )
        return {"users_deleted": deleted, "users_remaining": remaining}

    return [
        ("logins", logins),
        ("diagnoses", diagnoses),
        ("stuck_contracts", stuck_contracts),
        ("unidentified_ocr", unidentified_ocr),
        ("ocr_leftovers", ocr_leftovers),
        ("contracts", contracts),
        ("failed_originals", failed_originals),
        ("users", users),
    ]


async def run_cleanup(
    session_factory: async_sessionmaker[AsyncSession],
    store: TempFileStore,
    now: datetime | None = None,
    unconsented_retention: timedelta | None = None,
    ocr: OcrClient | None = None,
    notify: Callable[[uuid.UUID], Awaitable[None]] | None = None,
) -> CleanupReport:
    """모든 단계를 실행한다. 한 단계가 실패해도 다음 단계는 계속한다."""
    report = CleanupReport()
    steps = build_steps(
        store,
        now or datetime.now(UTC),
        unconsented_retention or timedelta(days=settings.unconsented_retention_days),
        ocr,
        notify,
    )
    for name, step in steps:
        try:
            async with session_factory() as db:
                report.counts.update(await step(db))
        except Exception as error:  # 취소(CancelledError)는 잡히지 않는다. 메시지는 남기지 않는다.
            report.failed.append(name)
            logger.warning("정리 단계 실패 step=%s error=%s", name, type(error).__name__)
    logger.info("정리 작업 결과 %s", report.to_json())
    return report


async def run() -> CleanupReport:
    if not settings.database_url:
        raise RuntimeError("DATABASE_URL이 없습니다")
    engine = create_engine(settings.database_url)
    try:
        async with (
            open_temp_file_store(settings) as store,
            contracts_service.open_ocr_client(settings.azure_docintel_endpoint) as ocr,
            push_service.open_http_client() as push_http,
        ):
            session_factory = create_session_factory(engine)

            async def notify(contract_id: uuid.UUID) -> None:
                await push_service.notify_contract_result(session_factory, push_http, contract_id)

            return await run_cleanup(session_factory, store, ocr=ocr, notify=notify)
    finally:
        await engine.dispose()


def main() -> int:
    logging.basicConfig(level=logging.INFO)
    try:
        report = asyncio.run(run())
    except Exception as error:  # 접속 정보가 섞일 수 있어 종류만 출력한다.
        sys.stdout.write(f"cleanup_failed {type(error).__name__}\n")
        return 1
    sys.stdout.write(report.to_json() + "\n")
    return 1 if report.failed else 0


if __name__ == "__main__":
    sys.exit(main())
