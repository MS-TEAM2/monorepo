import time
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

from sqlalchemy import event, exc
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

# 이 시간(초)보다 오래 놀았던 연결만 꺼낼 때 `SELECT 1`로 확인한다. 바로 전에 쓴 연결은 확인하지
# 않아 요청마다 DB 왕복이 하나 늘던 `pool_pre_ping`을 대신한다(SCRUM-358).
IDLE_PING_SECONDS = 60
# 연결이 풀에 있는 동안에도 중간 장비가 조용히 끊지 않게 TCP keepalive를 보낸다(libpq 매개변수).
# 놀기 시작해 `IDLE_PING_SECONDS` 안에 첫 신호를 보내도록 그보다 짧게 둔다.
KEEPALIVES = {
    "keepalives": 1,
    "keepalives_idle": 30,
    "keepalives_interval": 10,
    "keepalives_count": 3,
}
# 오래된 연결을 주기적으로 새로 만든다. 서버가 재시작된 뒤에도 연결이 오래 남지 않게 한다.
POOL_RECYCLE_SECONDS = 1800
_CHECKED_IN_AT = "checked_in_at"


def normalize_database_url(url: str) -> str:
    """`postgresql://` 형태로 받은 주소를 psycopg(v3) 드라이버용으로 바꾼다.

    Azure Database for PostgreSQL 연결 문자열은 보통 드라이버 표시가 없다.
    psycopg(v3)는 같은 주소로 비동기(앱)와 동기(Alembic)를 모두 지원한다.
    """
    for prefix in ("postgresql://", "postgres://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url.removeprefix(prefix)
    return url


class IdlePing:
    """풀에서 꺼낼 때 오래 놀았던 연결만 확인한다. 끊겼으면 풀이 새 연결로 바꿔 다시 꺼낸다.

    확인이 실패하면 `DisconnectionError`를 올린다. 풀은 그 연결을 버리고 새로 만들어 같은
    요청에서 다시 시도하므로, 끊긴 연결 때문에 첫 요청이 실패(503)하지 않는다.
    """

    def __init__(
        self,
        dialect,
        idle_seconds: float = IDLE_PING_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.dialect = dialect
        self.idle_seconds = idle_seconds
        self.clock = clock

    def on_checkin(self, dbapi_connection, connection_record) -> None:
        connection_record.info[_CHECKED_IN_AT] = self.clock()

    def on_checkout(self, dbapi_connection, connection_record, connection_proxy) -> None:
        checked_in_at = connection_record.info.get(_CHECKED_IN_AT)
        if checked_in_at is None or self.clock() - checked_in_at < self.idle_seconds:
            return
        try:
            alive = self.dialect.do_ping(dbapi_connection)
        except Exception as error:
            if self.dialect.is_disconnect(error, dbapi_connection, None):
                raise exc.DisconnectionError("놀던 연결이 끊겨 있습니다") from error
            raise
        if not alive:
            raise exc.DisconnectionError("놀던 연결이 응답하지 않습니다")


def install_idle_ping(
    engine,
    *,
    idle_seconds: float = IDLE_PING_SECONDS,
    clock: Callable[[], float] = time.monotonic,
) -> None:
    """비동기 엔진이면 안쪽 동기 엔진의 풀에 건다."""
    sync_engine = getattr(engine, "sync_engine", engine)
    ping = IdlePing(sync_engine.dialect, idle_seconds, clock)
    event.listen(sync_engine, "checkin", ping.on_checkin)
    event.listen(sync_engine, "checkout", ping.on_checkout)


def create_engine(url: str) -> AsyncEngine:
    """앱이 시작될 때 한 번 만든다. 만들 때는 접속하지 않고 처음 쿼리할 때 접속한다.

    연결은 이벤트 루프에 묶이므로 전역에 두지 않고 lifespan이 만들고 닫는다.
    """
    normalized = normalize_database_url(url)
    postgres = normalized.startswith("postgresql")
    # 제한 시간이 없으면 DB에 닿지 않을 때 요청이 끝없이 기다린다. 5초 안에 못 붙으면 503.
    connect_args = {"connect_timeout": 5, **KEEPALIVES} if postgres else {}
    engine = create_async_engine(
        normalized, pool_recycle=POOL_RECYCLE_SECONDS, connect_args=connect_args
    )
    install_idle_ping(engine)
    return engine


def create_session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    # 커밋 뒤 속성을 읽을 때 숨은 쿼리가 나가면 비동기에서 오류가 나므로 만료시키지 않는다.
    return async_sessionmaker(engine, expire_on_commit=False)


@asynccontextmanager
async def side_session(db: AsyncSession) -> AsyncIterator[AsyncSession]:
    """같은 엔진에 붙는 읽기 전용 세션을 하나 더 연다(SCRUM-358, 391).

    세션 하나를 동시에 쓸 수 없어서 독립인 조회를 나눠 실행할 때 쓴다. 자동 커밋 연결이라
    BEGIN·ROLLBACK 왕복이 없고, 쓰기에는 쓰지 않는다. 세션을 닫을 때 왕복이 쌓이지 않는다.
    """
    async with AsyncSession(bind=db.bind, expire_on_commit=False) as session:
        await session.connection(execution_options={"isolation_level": "AUTOCOMMIT"})
        yield session
