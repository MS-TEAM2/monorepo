"""연결 풀 설정(SCRUM-358). 요청마다 `SELECT 1`을 보내던 `pool_pre_ping`을 끄고, 오래 놀았던 연결만
꺼낼 때 확인한다. 끊긴 연결로 첫 요청이 실패(503)하지 않게 새 연결로 바꾸는지 본다."""

import asyncio
from types import SimpleNamespace

import psycopg
import pytest
import sqlalchemy as sa
from sqlalchemy import exc

from app.db import IDLE_PING_SECONDS, IdlePing, create_engine, install_idle_ping


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class FakeDialect:
    def __init__(self, *, result: bool = True, error: Exception | None = None, disconnect=False):
        self.result = result
        self.error = error
        self.disconnect = disconnect
        self.pings = 0

    def do_ping(self, connection) -> bool:
        self.pings += 1
        if self.error is not None:
            raise self.error
        return self.result

    def is_disconnect(self, error, connection, cursor) -> bool:
        return self.disconnect


def checked_out(ping: IdlePing, record) -> None:
    ping.on_checkout(object(), record, None)


def new_record() -> SimpleNamespace:
    return SimpleNamespace(info={})


def test_new_connection_is_not_pinged():
    dialect = FakeDialect()

    checked_out(IdlePing(dialect, clock=Clock()), new_record())

    assert dialect.pings == 0


def test_recently_used_connection_is_not_pinged():
    clock, dialect, record = Clock(), FakeDialect(), new_record()
    ping = IdlePing(dialect, clock=clock)
    ping.on_checkin(object(), record)
    clock.now += IDLE_PING_SECONDS - 1

    checked_out(ping, record)

    assert dialect.pings == 0


def test_long_idle_connection_is_pinged():
    clock, dialect, record = Clock(), FakeDialect(), new_record()
    ping = IdlePing(dialect, clock=clock)
    ping.on_checkin(object(), record)
    clock.now += IDLE_PING_SECONDS

    checked_out(ping, record)

    assert dialect.pings == 1


def test_failed_ping_asks_the_pool_for_a_new_connection():
    clock, record = Clock(), new_record()
    ping = IdlePing(FakeDialect(result=False), clock=clock)
    ping.on_checkin(object(), record)
    clock.now += IDLE_PING_SECONDS

    with pytest.raises(exc.DisconnectionError):
        checked_out(ping, record)


def test_disconnect_error_asks_the_pool_for_a_new_connection():
    clock, record = Clock(), new_record()
    dialect = FakeDialect(error=psycopg.OperationalError("server closed"), disconnect=True)
    ping = IdlePing(dialect, clock=clock)
    ping.on_checkin(object(), record)
    clock.now += IDLE_PING_SECONDS

    with pytest.raises(exc.DisconnectionError):
        checked_out(ping, record)


def test_other_errors_are_not_hidden():
    clock, record = Clock(), new_record()
    ping = IdlePing(FakeDialect(error=ValueError("bug")), clock=clock)
    ping.on_checkin(object(), record)
    clock.now += IDLE_PING_SECONDS

    with pytest.raises(ValueError, match="bug"):
        checked_out(ping, record)


def make_sqlite_engine(tmp_path, clock: Clock | None):
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'pool.db'}")
    if clock is not None:
        install_idle_ping(engine, clock=clock)
    return engine


def stale_after_idle(engine, clock: Clock) -> None:
    """연결을 한 번 쓰고 풀에 돌려준 뒤 서버가 끊은 것처럼 닫고, 시간을 흘려보낸다."""
    with engine.connect() as connection:
        connection.execute(sa.text("SELECT 1"))
        raw = connection.connection.dbapi_connection
    raw.close()
    clock.now += IDLE_PING_SECONDS + 1


def test_pool_replaces_a_dead_idle_connection_without_an_error(tmp_path):
    clock = Clock()
    engine = make_sqlite_engine(tmp_path, clock)
    stale_after_idle(engine, clock)

    with engine.connect() as connection:
        assert connection.execute(sa.text("SELECT 1")).scalar_one() == 1


def test_without_the_check_a_dead_connection_fails(tmp_path):
    # 위 시험이 의미 있으려면 확인이 없을 때 실제로 실패해야 한다.
    clock = Clock()
    engine = make_sqlite_engine(tmp_path, None)
    stale_after_idle(engine, clock)

    with pytest.raises(exc.DBAPIError):
        with engine.connect() as connection:
            connection.execute(sa.text("SELECT 1"))


def test_engine_does_not_ping_on_every_checkout():
    engine = create_engine("postgresql://u:p@127.0.0.1:1/db")

    assert engine.pool._pre_ping is False


def test_postgres_connection_sends_keepalives(monkeypatch):
    # 놀고 있는 연결을 중간 장비가 조용히 끊지 않게, 끊겼다면 빨리 알아채게 한다.
    seen = {}

    async def fake_connect(*args, **kwargs):
        seen.update(kwargs)
        raise psycopg.OperationalError("stop")

    monkeypatch.setattr(psycopg.AsyncConnection, "connect", fake_connect)

    async def connect():
        async with create_engine("postgresql://u:p@127.0.0.1:1/keepalive_check").connect():
            pass

    with pytest.raises(Exception):  # noqa: B017 - 접속 시도만 가로채고 실패시킨다
        asyncio.run(connect())

    assert seen["keepalives"] == 1
    assert seen["keepalives_idle"] < IDLE_PING_SECONDS
