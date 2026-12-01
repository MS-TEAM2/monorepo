"""로그인·약관 동의 의존성: 보호 API 전부가 같은 순서(401 → 403 → 404)로 검사하는지 확인한다."""

import uuid

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from app.auth import service as auth_service
from app.deps import get_consented_user, get_db, get_login_user
from app.errors import AppError
from app.main import app

ID = "00000000-0000-4000-8000-000000000001"
USER_ID = uuid.UUID("00000000-0000-4000-8000-0000000000a1")
AUTH = {"Authorization": "Bearer any-token"}

# 약관에 동의하지 않아도 부를 수 있는 보호 API: A28, A29, A30, A34 (API 명세서 1장)
CONSENT_EXEMPT = {
    ("GET", "/api/v1/users/me"),
    ("POST", "/api/v1/auth/logout"),
    ("DELETE", "/api/v1/users/me"),
    ("POST", "/api/v1/users/me/consent"),
}


def dependency_calls(route) -> set:
    calls, stack = set(), [route.dependant]
    while stack:
        dependant = stack.pop()
        calls.add(dependant.call)
        stack.extend(dependant.dependencies)
    return calls


def all_routes() -> list:
    """등록된 모든 API 라우트. FastAPI가 `include_router`한 라우터를 감싸 두므로 풀어서 모은다."""
    routes = []
    for route in app.routes:
        if hasattr(route, "effective_route_contexts"):
            routes.extend(route.effective_route_contexts())
        elif isinstance(route, APIRoute):
            routes.append(route)
    return routes


def login_routes() -> list[tuple[str, str, object]]:
    found = [
        (method, route.path, route)
        for route in all_routes()
        if get_login_user in dependency_calls(route)
        for method in sorted(route.methods - {"HEAD", "OPTIONS"})
    ]
    # 라우트를 못 찾으면 아래 검사가 아무것도 확인하지 않고 통과하므로 알려진 라우트로 막는다.
    known = {(method, path) for method, path, _ in found}
    assert CONSENT_EXEMPT | {("POST", "/api/v1/diagnoses")} <= known, "라우트를 찾지 못했습니다"
    return found


def test_every_login_route_checks_consent_except_the_four_exempt_apis():
    without_consent = {
        (method, path)
        for method, path, route in login_routes()
        if get_consented_user not in dependency_calls(route)
    }

    # 새 라우트가 동의 검사를 빠뜨리면 여기서 걸린다. 예외를 늘리려면 API 명세서 1장부터 고친다.
    assert without_consent == CONSENT_EXEMPT


def concrete(path: str) -> str:
    return path.replace("{diagnosis_id}", ID).replace("{contract_id}", ID)


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def login(monkeypatch):
    """`find_login`이 돌려줄 값을 정하고 가짜 DB 세션을 넣는다."""
    state = {"result": None, "calls": 0}

    async def find_login(db, token, now):
        state["calls"] += 1
        return state["result"]

    async def fake_db():
        yield object()

    monkeypatch.setattr(auth_service, "find_login", find_login)
    app.dependency_overrides[get_db] = fake_db
    yield state
    app.dependency_overrides.clear()


def consented_routes():
    return [
        (method, path)
        for method, path, route in login_routes()
        if (method, path) not in CONSENT_EXEMPT
    ]


@pytest.mark.parametrize(("method", "path"), consented_routes())
def test_not_agreed_user_gets_403_before_anything_else(client, login, method, path):
    login["result"] = (USER_ID, uuid.uuid4(), False)

    response = client.request(method, concrete(path), headers=AUTH)

    # 요청 본문이 비어 있어도 422가 아니라 403이다. 서비스(자료 조회)에는 닿지 않는다.
    assert response.status_code == 403
    assert response.json()["code"] == "terms_not_agreed"
    assert response.headers["Cache-Control"] == "no-store"


@pytest.mark.parametrize(("method", "path"), consented_routes())
def test_missing_or_unusable_token_is_401_not_403(client, login, method, path):
    # 토큰이 없으면 DB를 열기 전에 401이다.
    no_header = client.request(method, concrete(path))
    assert (no_header.status_code, no_header.json()["code"]) == (401, "unauthorized")
    assert login["calls"] == 0

    # 만료·폐기된 세션, 탈퇴를 요청한 사용자는 find_login이 None이라 401이다.
    login["result"] = None
    unusable = client.request(method, concrete(path), headers=AUTH)
    assert (unusable.status_code, unusable.json()["code"]) == (401, "unauthorized")
    assert unusable.headers["WWW-Authenticate"] == "Bearer"


def test_exempt_apis_do_not_require_consent_but_still_require_login(client, login):
    # 동의하지 않은 사용자도 A28·A29·A30·A34는 403이 아니다(여기서는 로그인 검사까지만 확인한다).
    login["result"] = (USER_ID, uuid.uuid4(), False)
    for method, path in sorted(CONSENT_EXEMPT):
        response = get_login_only(client, method, path)
        assert response.status_code != 403, (method, path)

    login["result"] = None
    for method, path in sorted(CONSENT_EXEMPT):
        response = client.request(method, path, headers=AUTH)
        assert response.status_code == 401, (method, path)


def get_login_only(client, method, path):
    """서비스를 부르지 않도록 로그인 검사 뒤의 서비스 호출을 가짜로 막고 요청한다."""
    from app.auth import service as auth
    from app.users import service as users

    async def done(*args, **kwargs):
        # 로그인 검사를 지났다는 뜻이다. 403이 아닌 다른 오류로 끝낸다.
        raise AppError(503, "service_unavailable", "시험용")

    patched = [
        (auth, "revoke_session"),
        (users, "get_me"),
        (users, "agree_terms"),
        (users, "delete_me"),
    ]
    saved = [(module, name, getattr(module, name)) for module, name in patched]
    for module, name in patched:
        setattr(module, name, done)
    try:
        return client.request(method, path, headers=AUTH, json={"terms_version": "x"})
    finally:
        for module, name, original in saved:
            setattr(module, name, original)
