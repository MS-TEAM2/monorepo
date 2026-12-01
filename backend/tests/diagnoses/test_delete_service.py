"""A12 진단 삭제의 업무 규칙: 요청 기록 → 삭제 순서와 오류 처리. DB 동작은 test_delete_db.py."""

import asyncio
import uuid

import pytest
from sqlalchemy.exc import SQLAlchemyError

from app.diagnoses import service
from app.errors import AppError

USER_ID = uuid.UUID("00000000-0000-4000-8000-0000000000a1")
DIAGNOSIS_ID = uuid.UUID("00000000-0000-4000-8000-000000000001")


class ScriptedDb:
    """`scalar`(요청 기록)와 `execute`(삭제)의 결과를 정해 두고 호출을 기록한다."""

    def __init__(self, requested=DIAGNOSIS_ID, request_error=None, delete_error=None):
        self.requested = requested
        self.request_error = request_error
        self.delete_error = delete_error
        self.events: list[str] = []

    async def scalar(self, statement):
        self.events.append("request")
        if self.request_error:
            raise self.request_error
        return self.requested

    async def execute(self, statement):
        self.events.append("delete")
        if self.delete_error:
            raise self.delete_error

    async def commit(self):
        self.events.append("commit")

    async def rollback(self):
        self.events.append("rollback")


def delete(db):
    return asyncio.run(service.delete_diagnosis(db, USER_ID, DIAGNOSIS_ID))


def test_records_request_before_deleting():
    db = ScriptedDb()

    assert delete(db) is True
    # 요청을 먼저 기록해 커밋한 뒤에 지운다(조회가 먼저 막힌다).
    assert db.events == ["request", "commit", "delete", "commit"]


def test_not_found_when_not_visible_and_deletes_nothing():
    # 다른 사용자, 이미 삭제 요청, 만료는 한 쿼리의 조건이라 모두 같은 결과(0건)다.
    db = ScriptedDb(requested=None)

    with pytest.raises(AppError) as error:
        delete(db)

    assert (error.value.status, error.value.code) == (404, "not_found")
    assert db.events == ["request", "rollback"]


def test_is_503_when_request_cannot_be_recorded():
    db = ScriptedDb(request_error=SQLAlchemyError("secret-database-detail"))

    with pytest.raises(AppError) as error:
        delete(db)

    assert (error.value.status, error.value.code) == (503, "service_unavailable")
    assert "secret-database-detail" not in error.value.detail
    assert "delete" not in db.events


def test_leaves_the_rest_to_cleanup_when_delete_fails():
    # 요청은 이미 커밋돼 조회가 막혔으므로 오류 대신 202(False)로 정리 작업에 넘긴다.
    db = ScriptedDb(delete_error=SQLAlchemyError("secret-database-detail"))

    assert delete(db) is False
    assert db.events == ["request", "commit", "delete", "rollback"]
