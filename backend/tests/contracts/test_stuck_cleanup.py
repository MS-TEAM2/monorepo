"""멈춘 분석 처리와 남은 원본·OCR 보관분 정리(SCRUM-144)의 판단과 순서. DB 동작은
test_contract_db.py(실제 DB)에서 확인한다."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest

from ai_core.contract.ocr import OcrError
from ai_core.contract.ocr_fake import FakeOcrClient
from app.contracts import service

NOW = datetime(2026, 12, 2, tzinfo=UTC)


class FakeDb:
    """실행한 문장을 기록하고 미리 정한 결과를 차례로 돌려준다."""

    def __init__(self, *results):
        self.results = list(results)
        self.log: list[str] = []
        self.statements = []

    def _pop(self):
        return self.results.pop(0)

    async def execute(self, statement):
        self.log.append("execute")
        self.statements.append(statement)
        return self._pop()

    async def scalar(self, statement):
        self.log.append("scalar")
        self.statements.append(statement)
        return self._pop()

    async def commit(self):
        self.log.append("commit")

    async def rollback(self):
        self.log.append("rollback")


def rows(*items):
    return SimpleNamespace(all=lambda: list(items))


def changed(count):
    return SimpleNamespace(rowcount=count)


def sql(statement) -> str:
    return str(statement.compile(compile_kwargs={"literal_binds": False}))


def params(statement) -> dict:
    return statement.compile().params


# --- fail_stuck_contracts ---


def test_stuck_contracts_become_failed_with_timeout_code():
    db = FakeDb(changed(2))

    count = asyncio.run(service.fail_stuck_contracts(db, NOW))

    assert count == 2
    assert db.log == ["execute", "commit"]
    values = params(db.statements[0])
    assert values["status"] == "failed"
    assert values["step"] is None
    assert values["error_code"] == "timeout"
    assert values["updated_at"] == NOW
    # 처리 중이면서 10분 전까지 갱신된 계약만 바꾼다.
    assert values["status_1"] == "processing"
    assert values["updated_at_1"] == NOW - timedelta(minutes=10)


def test_stuck_threshold_is_ten_minutes():
    assert service.STUCK_AFTER == timedelta(minutes=10)


def test_failing_stuck_contracts_does_not_touch_files():
    db = FakeDb(changed(0))

    asyncio.run(service.fail_stuck_contracts(db, NOW))

    assert "contract_files" not in sql(db.statements[0])


# --- purge_ocr_leftovers ---


def leftover(result_id):
    return SimpleNamespace(id=uuid.uuid4(), ocr_result_id=result_id)


def test_deletes_leftover_ocr_and_records_it():
    ocr = FakeOcrClient()
    ocr.stored.update({"r1", "r2"})
    db = FakeDb(rows(leftover("r1"), leftover("r2")), changed(1), changed(1))

    deleted, remaining = asyncio.run(service.purge_ocr_leftovers(db, ocr, NOW))

    assert (deleted, remaining) == (2, 0)
    assert ocr.calls == [("delete", "r1"), ("delete", "r2")]
    assert ocr.stored == set()
    # 외부 호출 전에 읽기 트랜잭션을 끝낸다.
    assert db.log == ["execute", "rollback", "execute", "execute", "commit"]
    values = params(db.statements[1])
    assert values["ocr_result_id"] is None
    assert values["ocr_deleted_at"] == NOW


def test_only_failed_and_canceling_contracts_are_selected():
    db = FakeDb(rows())

    asyncio.run(service.purge_ocr_leftovers(db, FakeOcrClient(), NOW))

    query = sql(db.statements[0])
    assert "contracts.status IN" in query
    # IN 조건의 값은 하나의 묶음 인자로 들어간다.
    assert ["failed", "canceling"] in [
        list(v) for v in params(db.statements[0]).values() if isinstance(v, (list, tuple))
    ]
    assert "ocr_result_id IS NOT NULL" in query
    assert "ocr_deleted_at IS NULL" in query


def test_failed_ocr_delete_keeps_the_result_id_for_the_next_run(caplog):
    ocr = FakeOcrClient(delete_failures=1)
    ocr.stored.update({"r1", "r2"})
    db = FakeDb(rows(leftover("r1"), leftover("r2")), changed(1))

    deleted, remaining = asyncio.run(service.purge_ocr_leftovers(db, ocr, NOW))

    assert (deleted, remaining) == (1, 1)
    # 실패한 파일은 기록하지 않아 결과 ID가 남고, 다음 파일은 계속한다.
    assert len(db.statements) == 2
    assert params(db.statements[1])["ocr_result_id_1"] == "r2"
    assert "r1" not in caplog.text


def test_all_deletes_failing_records_nothing():
    class Broken(FakeOcrClient):
        async def delete(self, result_id):
            raise OcrError("service_unavailable")

    db = FakeDb(rows(leftover("r1")))

    assert asyncio.run(service.purge_ocr_leftovers(db, Broken(), NOW)) == (0, 1)
    assert len(db.statements) == 1


def test_no_leftovers_calls_nothing():
    ocr = FakeOcrClient()

    assert asyncio.run(service.purge_ocr_leftovers(FakeDb(rows()), ocr, NOW)) == (0, 0)
    assert ocr.calls == []


def test_ocr_error_details_are_not_logged(caplog):
    class Leaky(FakeOcrClient):
        async def delete(self, result_id):
            raise RuntimeError("secret-contract-text")

    asyncio.run(service.purge_ocr_leftovers(FakeDb(rows(leftover("r1"))), Leaky(), NOW))

    assert "secret-contract-text" not in caplog.text
    assert "RuntimeError" in caplog.text


# --- purge_failed_originals ---


class FakeStore:
    def __init__(self, failing=()):
        self.deleted = []
        self.failing = set(failing)

    async def delete(self, key):
        if key in self.failing:
            raise OSError("secret-blob-detail")
        self.deleted.append(key)


def file_row(key):
    return SimpleNamespace(id=uuid.uuid4(), blob_key=key)


def test_failed_originals_are_deleted_and_recorded_then_contract_is_marked():
    store = FakeStore()
    db = FakeDb(rows(file_row("a"), file_row("b")), changed(2), changed(1), 0)

    remaining = asyncio.run(service.purge_failed_originals(db, store, NOW))

    assert remaining == 0
    assert store.deleted == ["a", "b"]
    assert db.log == ["execute", "rollback", "execute", "execute", "scalar", "commit"]
    assert params(db.statements[1])["blob_deleted_at"] == NOW
    assert params(db.statements[2])["original_deleted_at"] == NOW


def test_blob_delete_failure_keeps_blob_key_and_goes_on(caplog):
    store = FakeStore(failing={"a"})
    db = FakeDb(rows(file_row("a"), file_row("b")), changed(1), changed(0), 1)

    remaining = asyncio.run(service.purge_failed_originals(db, store, NOW))

    assert remaining == 1
    assert store.deleted == ["b"]
    assert "secret-blob-detail" not in caplog.text


def test_contract_is_marked_only_when_nothing_is_left():
    db = FakeDb(rows(), changed(0), 0)

    asyncio.run(service.purge_failed_originals(db, FakeStore(), NOW))

    query = sql(db.statements[1])
    assert "UPDATE contracts SET original_deleted_at" in query
    # Blob 원본이 남았거나 OCR 보관분 삭제를 확인하지 못한 파일이 있는 계약은 표시하지 않는다.
    assert "NOT (EXISTS" in query
    assert "blob_key IS NOT NULL" in query
    assert "ocr_started_at IS NOT NULL" in query
    assert "ocr_deleted_at IS NULL" in query


def test_only_failed_contracts_without_deletion_time_are_selected():
    db = FakeDb(rows(), changed(0), 0)

    asyncio.run(service.purge_failed_originals(db, FakeStore(), NOW))

    query = sql(db.statements[0])
    assert "contracts.status =" in query
    assert "original_deleted_at IS NULL" in query
    assert params(db.statements[0])["status_1"] == "failed"


# --- open_ocr_client ---


def test_no_ocr_endpoint_gives_no_client():
    async def main():
        async with service.open_ocr_client(None) as ocr:
            return ocr

    assert asyncio.run(main()) is None


@pytest.mark.parametrize("endpoint", [None, ""])
def test_empty_endpoint_never_opens_azure(endpoint, monkeypatch):
    monkeypatch.setitem(__import__("sys").modules, "azure.identity.aio", None)

    async def main():
        async with service.open_ocr_client(endpoint) as ocr:
            return ocr

    assert asyncio.run(main()) is None
