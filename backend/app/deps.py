import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Annotated

from fastapi import Depends, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import service as auth_service
from app.errors import AppError
from app.storage import TempFileStore


async def get_db(request: Request) -> AsyncIterator[AsyncSession]:
    """요청마다 DB 세션을 하나 열고 끝나면 닫는다. 접속 주소가 없으면 503."""
    factory = request.app.state.session_factory
    if factory is None:
        raise AppError(503, "service_unavailable", "데이터베이스가 설정되지 않았습니다")
    async with factory() as session:
        yield session


DbSession = Annotated[AsyncSession, Depends(get_db)]


def get_temp_store(request: Request) -> TempFileStore:
    """lifespan에서 연 임시 원본 저장소(계약서 원본 삭제에 쓴다)."""
    return request.app.state.temp_store


TempStore = Annotated[TempFileStore, Depends(get_temp_store)]


_bearer = HTTPBearer(auto_error=False, description="A01에서 받은 세션 토큰")


async def get_bearer_token(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> str:
    """`Authorization: Bearer 토큰`을 꺼낸다. 없거나 형식이 틀리면 401.

    토큰이 유효한지는 확인하지 않는다. 이 값만으로 사용자 자료를 내주지 않고 CurrentUser를 쓴다.
    DB 의존성보다 먼저 선언해 토큰이 없으면 DB를 열지 않게 한다.
    """
    if credentials is None:
        raise AppError(401, "unauthorized", "로그인이 필요합니다", {"WWW-Authenticate": "Bearer"})
    return credentials.credentials


BearerToken = Annotated[str, Depends(get_bearer_token)]


@dataclass(frozen=True)
class LoginUser:
    user_id: uuid.UUID
    session_id: uuid.UUID
    # 동의한 약관 버전이 현재 버전과 같을 때만 true (A28의 `terms_agreed`와 같다)
    terms_agreed: bool


async def get_login_user(token: BearerToken, db: DbSession, response: Response) -> LoginUser:
    """로그인 필수. 없는 토큰, 만료, 로그아웃, 탈퇴 요청은 모두 401.

    약관에 동의하지 않은 사용자도 통과한다. A28·A29·A30·A34만 이 의존성을 직접 쓰고, 나머지
    보호 API는 `ConsentedUser`를 쓴다. 라우트에서는 `user: CurrentUser`를 `db: DbSession`보다
    먼저 선언해 토큰이 없으면 DB를 열지 않게 한다. 조회 트랜잭션은 여기서 끝난다. 자료의
    소유권(404)은 각 도메인 쿼리에서 `user.user_id`로 확인한다. 라우트가 Response를 직접 만들어
    돌려주면 아래 헤더가 붙지 않는다.
    """
    found = await auth_service.find_login(db, token, datetime.now(UTC))
    if found is None:
        raise AppError(401, "unauthorized", "로그인이 만료됐습니다", {"WWW-Authenticate": "Bearer"})
    response.headers["Cache-Control"] = "no-store"
    return LoginUser(*found)


CurrentUser = Annotated[LoginUser, Depends(get_login_user)]


async def get_consented_user(user: CurrentUser) -> LoginUser:
    """로그인 필수 + 약관 동의. 검사 순서는 401(토큰) → 403(미동의) → 404(남의 자료)다."""
    if not user.terms_agreed:
        # 오류 응답에는 CurrentUser가 붙인 헤더가 실리지 않으므로 여기서 직접 준다.
        raise AppError(
            403,
            "terms_not_agreed",
            "약관에 동의해야 이용할 수 있습니다",
            {"Cache-Control": "no-store"},
        )
    return user


ConsentedUser = Annotated[LoginUser, Depends(get_consented_user)]


async def get_optional_bearer_token(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> str | None:
    """인증 `선택` API용. 헤더가 없으면 None, 있는데 Bearer 형식이 아니면 401.

    토큰이 유효한지(만료·폐기)는 확인하지 않는다. 라우트는 이 값 대신 `OptionalConsentedUser`를
    쓴다.
    """
    if credentials is not None:
        return credentials.credentials
    if "authorization" in request.headers:
        raise AppError(
            401, "unauthorized", "로그인 정보가 올바르지 않습니다", {"WWW-Authenticate": "Bearer"}
        )
    return None


OptionalBearerToken = Annotated[str | None, Depends(get_optional_bearer_token)]


async def get_optional_consented_user(
    token: OptionalBearerToken, db: DbSession, response: Response
) -> LoginUser | None:
    """로그인 선택. 토큰이 없거나 약관에 동의하지 않았으면 로그인하지 않은 것처럼 None.

    토큰이 있는데 없는 토큰, 만료·폐기, 탈퇴 요청이면 401이다(형식이 틀려도 401). 응답은 로그인
    여부와 상관없이 `no-store`다. 라우트에서는 `db: DbSession`보다 먼저 선언한다.
    """
    response.headers["Cache-Control"] = "no-store"
    if token is None:
        return None
    found = await auth_service.find_login(db, token, datetime.now(UTC))
    if found is None:
        raise AppError(401, "unauthorized", "로그인이 만료됐습니다", {"WWW-Authenticate": "Bearer"})
    user = LoginUser(*found)
    return user if user.terms_agreed else None


OptionalConsentedUser = Annotated[LoginUser | None, Depends(get_optional_consented_user)]
