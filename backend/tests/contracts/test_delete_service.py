"""A19 계약 삭제의 업무 규칙: 취소 중 표시 → 원본·기록 삭제 순서와 오류 처리.

원본 삭제와 CASCADE 같은 DB 동작은 test_delete_db.py에서 확인한다.
"""

import asyncio
import uuid

import pytest
from sqlalchemy.exc import SQLAlchemyError

from app.contracts import service
from app.errors import AppError

USER_ID = uuid.UUID("00000000-0000-4000-8000-0000000000a1")
CONTRACT_ID = uuid.UUID("00000000-0000-4000-8000-000000000004")
STORE = object()


class ScriptedDb:
    def __init__(self, requested=CONTRACT_ID, request_error=None):
        self.requested = requested
        self.request_error = request_error
        self.events: list[str] = []

    async def scalar(self, statement):
        self.events.append("request")
        if self.request_error:
            raise self.request_error
        return self.requested

    async def commit(self):
        self.events.append("commit")

    async def rollback(self):
        self.events.append("rollback")


@pytest.fixture
def purge(monkeypatch):
    """원본·기록 삭제를 가짜로 바꾼다. `outcome`이 예외면 던지고 아니면 그 값을 돌려준다."""
    state = {"outcome": True, "calls": []}

    async def fake_purge(db, store, *conditions, now):
        db.events.append("purge")
        state["calls"].append((store, len(conditions)))
        if isinstance(state["outcome"], Exception):
            raise state["outcome"]
        return state["outcome"]

    monkeypatch.setattr(service, "purge_canceling_contracts", fake_purge)
    return state


def delete(db):
    return asyncio.run(service.delete_contract(db, STORE, USER_ID, CONTRACT_ID))


def test_marks_canceling_before_purging(purge):
    db = ScriptedDb()

    assert delete(db) is True
    # 취소 중을 먼저 커밋해 조회와 분석 결과 저장을 막은 뒤에 지운다.
    assert db.events == ["request", "commit", "purge", "commit"]
    assert purge["calls"] == [(STORE, 1)]


def test_is_202_when_something_remains(purge):
    purge["outcome"] = False
    db = ScriptedDb()

    assert delete(db) is False
    assert db.events == ["request", "commit", "purge", "commit"]


def test_not_found_when_not_visible_and_purges_nothing(purge):
    # 다른 사용자, 이미 취소 중, 만료는 한 쿼리의 조건이라 모두 같은 결과(0건)다.
    db = ScriptedDb(requested=None)

    with pytest.raises(AppError) as error:
        delete(db)

    assert (error.value.status, error.value.code) == (404, "not_found")
    assert db.events == ["request", "rollback"]
    assert purge["calls"] == []


def test_is_503_when_request_cannot_be_recorded(purge):
    db = ScriptedDb(request_error=SQLAlchemyError("secret-database-detail"))

    with pytest.raises(AppError) as error:
        delete(db)

    assert (error.value.status, error.value.code) == (503, "service_unavailable")
    assert "secret-database-detail" not in error.value.detail
    assert purge["calls"] == []


def test_leaves_the_rest_to_cleanup_when_purge_fails(purge):
    purge["outcome"] = SQLAlchemyError("secret-database-detail")
    db = ScriptedDb()

    assert delete(db) is False
    assert db.events == ["request", "commit", "purge", "rollback"]


# A40 선택 삭제

IDS = [uuid.UUID(int=i + 1) for i in range(3)]


class BulkDb:
    def __init__(self, requested, request_error=None):
        self.requested = requested
        self.request_error = request_error
        self.events: list[str] = []

    async def scalars(self, statement):
        self.events.append("request")
        if self.request_error:
            raise self.request_error
        return type("Scalars", (), {"all": lambda _self: self.requested})()

    async def commit(self):
        self.events.append("commit")

    async def rollback(self):
        self.events.append("rollback")


def bulk_delete(db, ids):
    return asyncio.run(service.delete_contracts(db, STORE, USER_ID, ids))


def test_bulk_marks_canceling_before_purging_and_splits_not_found(purge):
    db = BulkDb(requested=[IDS[2], IDS[0]])

    result = bulk_delete(db, IDS)

    assert result.model_dump() == {
        "deleted_ids": [IDS[0], IDS[2]],
        "deleting_ids": [],
        "not_found_ids": [IDS[1]],
    }
    assert db.events == ["request", "commit", "purge", "commit"]
    assert purge["calls"] == [(STORE, 1)]


def test_bulk_reports_all_requested_as_deleting_when_something_remains(purge):
    purge["outcome"] = False
    db = BulkDb(requested=[IDS[0], IDS[1]])

    result = bulk_delete(db, IDS)

    assert result.model_dump() == {
        "deleted_ids": [],
        "deleting_ids": [IDS[0], IDS[1]],
        "not_found_ids": [IDS[2]],
    }


def test_bulk_is_not_an_error_when_nothing_is_visible(purge):
    db = BulkDb(requested=[])

    result = bulk_delete(db, IDS)

    assert (result.deleted_ids, result.deleting_ids, result.not_found_ids) == ([], [], IDS)
    assert purge["calls"] == []


def test_bulk_is_503_when_request_cannot_be_recorded(purge):
    db = BulkDb(requested=[], request_error=SQLAlchemyError("secret-database-detail"))

    with pytest.raises(AppError) as error:
        bulk_delete(db, IDS)

    assert (error.value.status, error.value.code) == (503, "service_unavailable")
    assert "secret-database-detail" not in error.value.detail
    assert purge["calls"] == []


def test_bulk_leaves_requested_ones_to_cleanup_when_purge_fails(purge):
    purge["outcome"] = SQLAlchemyError("secret-database-detail")
    db = BulkDb(requested=[IDS[0]])

    result = bulk_delete(db, IDS)

    assert (result.deleted_ids, result.deleting_ids) == ([], [IDS[0]])
    assert db.events == ["request", "commit", "purge", "rollback"]
