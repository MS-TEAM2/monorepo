"""정리 작업의 단계 실행 순서, 실패 격리, 출력. 지우는 규칙의 DB 동작은 test_cleanup_db.py."""

import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy.exc import SQLAlchemyError

from app.auth import service as auth_service
from app.contracts import service as contracts_service
from app.diagnoses import service as diagnoses_service
from app.jobs import cleanup
from app.users import service as users_service

NOW = datetime(2026, 12, 1, tzinfo=UTC)
RETENTION = timedelta(days=7)
STORE = object()
OCR = object()
ORDER = [
    "logins",
    "diagnoses",
    "stuck",
    "unidentified_ocr",
    "ocr_leftovers",
    "expire",
    "purge",
    "failed_originals",
    "users",
]


def session_factory():
    @asynccontextmanager
    async def open_session():
        yield object()

    return open_session


@pytest.fixture
def steps(monkeypatch):
    """서비스 함수를 가짜로 바꿔 부른 순서와 인자를 기록한다."""
    calls: list[str] = []

    def fake(name, result, error=None):
        async def run(db, *args):
            calls.append(name)
            if error is not None:
                raise error
            return result

        monkeypatch.setattr(*name_target[name], run)

    name_target = {
        "logins": (auth_service, "purge_expired_logins"),
        "diagnoses": (diagnoses_service, "purge_diagnoses"),
        "stuck": (contracts_service, "fail_stuck_contracts"),
        "unidentified_ocr": (contracts_service, "close_unidentified_ocr"),
        "ocr_leftovers": (contracts_service, "purge_ocr_leftovers"),
        "failed_originals": (contracts_service, "purge_failed_originals"),
        "expire": (contracts_service, "expire_contracts"),
        "purge": (contracts_service, "purge_all_canceling_contracts"),
        "users": (users_service, "purge_pending_users"),
    }
    defaults = {
        "logins": (3, 2),
        "diagnoses": 4,
        "stuck": 6,
        "unidentified_ocr": 1,
        "ocr_leftovers": (7, 8),
        "failed_originals": 9,
        "expire": 5,
        "purge": 0,
        "users": (2, 1),
    }
    for name, result in defaults.items():
        fake(name, result)
    return calls, fake


def run_all(ocr=OCR):
    return asyncio.run(cleanup.run_cleanup(session_factory(), STORE, NOW, RETENTION, ocr))


def test_runs_every_step_in_order_and_reports_counts(steps):
    calls, _ = steps

    report = run_all()

    # 멈춘 계약을 먼저 실패로 바꾸고 OCR을 닫거나 지워야 같은 실행에서 원본과 계약을 지울 수 있다.
    assert calls == ORDER
    assert report.failed == []
    assert report.counts == {
        "sessions_deleted": 3,
        "login_attempts_deleted": 2,
        "diagnoses_deleted": 4,
        "contracts_failed_stuck": 6,
        "ocr_without_id_closed": 1,
        "ocr_leftovers_deleted": 7,
        "ocr_leftovers_remaining": 8,
        "contracts_expired": 5,
        "contracts_remaining": 0,
        "failed_originals_remaining": 9,
        "users_deleted": 2,
        "users_remaining": 1,
    }


def test_a_failing_step_does_not_stop_the_next_ones(steps, caplog):
    calls, fake = steps
    fake("diagnoses", 0, SQLAlchemyError("secret-database-detail"))
    caplog.set_level(logging.INFO)

    report = run_all()

    assert calls == ORDER
    assert report.failed == ["diagnoses"]
    assert "diagnoses_deleted" not in report.counts
    assert report.counts["users_deleted"] == 2
    # 로그에는 단계와 예외 종류만 남고 메시지는 남지 않는다.
    assert "secret-database-detail" not in caplog.text
    assert "step=diagnoses error=SQLAlchemyError" in caplog.text


def test_retention_defaults_to_the_setting(steps, monkeypatch):
    seen = []

    async def spy(db, store, now, retention):
        seen.append((store, now, retention))
        return 0, 0

    monkeypatch.setattr(users_service, "purge_pending_users", spy)
    monkeypatch.setattr(cleanup.settings, "unconsented_retention_days", 9)

    asyncio.run(cleanup.run_cleanup(session_factory(), STORE, NOW))
    asyncio.run(cleanup.run_cleanup(session_factory(), STORE, NOW, timedelta(days=2)))

    assert [(s, r) for s, _, r in seen] == [(STORE, timedelta(days=9)), (STORE, timedelta(days=2))]


def test_ocr_step_is_skipped_without_an_ocr_client(steps):
    calls, _ = steps

    report = run_all(ocr=None)

    assert "ocr_leftovers" not in calls
    assert report.failed == []
    assert report.counts["ocr_leftovers_skipped"] == 1
    assert "ocr_leftovers_deleted" not in report.counts
    # 나머지 단계는 그대로 실행한다.
    assert calls == [name for name in ORDER if name != "ocr_leftovers"]


def test_ocr_client_and_store_are_passed_to_the_steps(monkeypatch):
    seen = []

    async def leftovers(db, ocr, now):
        seen.append(("ocr", ocr, now))
        return 0, 0

    async def originals(db, store, now):
        seen.append(("store", store, now))
        return 0

    monkeypatch.setattr(contracts_service, "purge_ocr_leftovers", leftovers)
    monkeypatch.setattr(contracts_service, "purge_failed_originals", originals)
    zeros = [
        (auth_service, "purge_expired_logins", (0, 0)),
        (diagnoses_service, "purge_diagnoses", 0),
        (contracts_service, "fail_stuck_contracts", 0),
        (contracts_service, "close_unidentified_ocr", 0),
        (contracts_service, "expire_contracts", 0),
        (contracts_service, "purge_all_canceling_contracts", 0),
        (users_service, "purge_pending_users", (0, 0)),
    ]
    for module, name, result in zeros:

        async def zero(db, *args, result=result):
            return result

        monkeypatch.setattr(module, name, zero)

    run_all()

    assert seen == [("ocr", OCR, NOW), ("store", STORE, NOW)]


@pytest.mark.parametrize(("failed", "code"), [([], 0), (["users"], 1)])
def test_exit_code_is_one_only_when_a_step_failed(monkeypatch, capsys, failed, code):
    async def fake_run():
        return cleanup.CleanupReport(counts={"users_deleted": 1}, failed=failed)

    monkeypatch.setattr(cleanup, "run", fake_run)

    assert cleanup.main() == code
    assert capsys.readouterr().out == (
        '{"counts": {"users_deleted": 1}, "failed": ' + ('["users"]' if failed else "[]") + "}\n"
    )


def test_startup_failure_prints_only_the_error_type(monkeypatch, capsys):
    async def fake_run():
        raise OSError("secret-connection-string")

    monkeypatch.setattr(cleanup, "run", fake_run)

    assert cleanup.main() == 1
    assert capsys.readouterr().out == "cleanup_failed OSError\n"


def test_requires_database_url(monkeypatch):
    monkeypatch.setattr(cleanup.settings, "database_url", None)

    with pytest.raises(RuntimeError):
        asyncio.run(cleanup.run())
