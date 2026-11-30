from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Path, Query, Response
from fastapi.responses import RedirectResponse

from app.auth import service
from app.auth.dependencies import OidcHttp
from app.auth.schemas import TokenRequest, TokenResponse
from app.deps import CurrentUser, DbSession
from app.errors import error_responses

router = APIRouter(prefix="/auth", tags=["auth"])

# 지원하지 않는 공급자는 422가 아니라 404다. 타입으로 막지 않고 명세에만 값을 적는다.
ProviderPath = Annotated[str, Path(json_schema_extra={"enum": ["google", "kakao"]})]


@router.post(
    "/token",
    status_code=201,
    response_model=TokenResponse,
    responses=error_responses(400, 409, 422, 429, 503),
    summary="1회용 코드를 세션 토큰으로 교환 (A01)",
)
async def issue_token(db: DbSession, response: Response, body: TokenRequest) -> TokenResponse:
    response.headers["Cache-Control"] = "no-store"
    return await service.exchange_code(db, body.code, body.code_verifier, datetime.now(UTC))


@router.get(
    "/{provider}/start",
    status_code=302,
    response_class=RedirectResponse,
    responses=error_responses(404, 422, 429, 503),
    summary="소셜 로그인 시작 (A26)",
    description=(
        "브라우저가 직접 여는 주소다. 성공하면 공급자 로그인 화면으로 이동한다. "
        "`client`가 올바르면 입력 오류도 JSON 대신 돌아갈 주소의 "
        "`error=terms_outdated` 또는 `error=invalid_request`로 302 이동한다. "
        "`client`가 잘못되면 422, 지원하지 않는 공급자는 404다. "
        "약관 동의는 시작할 때가 아니라 로그인 직후 A34에서 받는다."
    ),
)
async def start_login(
    db: DbSession,
    provider: ProviderPath,
    client: Annotated[Literal["web", "app"], Query()],
    # 아래 두 값의 오류는 302로 돌려보내야 해서 FastAPI 검증을 걸지 않는다.
    code_challenge: Annotated[str | None, Query(description="필수. S256, base64url 43자")] = None,
    terms_version: Annotated[
        str | None,
        Query(
            description=(
                "선택. 이미 배포된 앱용이며 보내면 그 버전으로 동의한 것으로 본다. "
                "새 웹은 보내지 않는다"
            )
        ),
    ] = None,
) -> RedirectResponse:
    url = await service.start_login(db, provider, client, code_challenge, terms_version)
    return RedirectResponse(url, status_code=302)


@router.get(
    "/{provider}/callback",
    status_code=302,
    response_class=RedirectResponse,
    responses=error_responses(404, 422, 429, 503),
    summary="소셜 로그인 콜백 (A27)",
    description=(
        "공급자가 부른다. 성공하면 1회용 `code`를, 실패하면 `error`"
        "(`cancelled`, `provider_error`, `expired`, `account_deleting`)를 "
        "쿼리에 붙여 돌아갈 주소로 302 이동한다. 신규 가입자는 약관에 동의하지 않은 "
        "상태로 만들고 동의는 A34에서 받는다. A26에 `terms_version`이 있었으면 그 버전으로 "
        "동의한 것으로 보고 가입·갱신한다."
    ),
)
async def finish_login(
    db: DbSession,
    http: OidcHttp,
    provider: ProviderPath,
    # state가 없거나 틀려도 302(error=expired)로 답해야 해서 모두 선택값으로 받는다.
    state: Annotated[str | None, Query()] = None,
    code: Annotated[str | None, Query(description="공급자가 준 인가 코드")] = None,
    error: Annotated[str | None, Query(description="공급자가 알려 준 오류")] = None,
) -> RedirectResponse:
    url = await service.finish_login(db, http, provider, state, code, error)
    return RedirectResponse(url, status_code=302)


@router.post(
    "/logout",
    status_code=204,
    responses=error_responses(401, 429, 503),
    summary="로그아웃 (A29)",
)
async def logout(user: CurrentUser, db: DbSession) -> None:
    await service.revoke_session(db, user.session_id, datetime.now(UTC))
