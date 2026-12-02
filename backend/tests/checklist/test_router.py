"""체크리스트 기록 API 명세(A35–A37)와 라우트의 동작. DB는 가짜 세션으로 바꾼다."""

import asyncio
import uuid
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.checklist import service
from app.checklist.schemas import ChecklistRecordRequest
from app.deps import LoginUser, get_db, get_login_user
from app.errors import AppError
from app.main import app

URL = "/api/v1/checklist-record"
USER_ID = uuid.UUID("00000000-0000-4000-8000-000000000010")
AUTH = {"Authorization": "Bearer any-token"}
BODY = {
    "category_id": "cafe",
    "report_type": "휴게음식점",
    "conditions": ["franchise"],
    "done": ["building-use", "lease-contract"],
}
NOW = datetime(2026, 12, 2, tzinfo=UTC)


class FakeDb:
    """execute/scalar가 미리 정한 결과를 차례로 돌려준다. 보낸 문장은 `statements`에 남긴다."""

    def __init__(self, *results):
        self.results = list(results)
        self.statements = []
        self.commits = 0

    def _next(self, statement):
        self.statements.append(statement)
        result = self.results.pop(0)
        if isinstance(result, Exception):
            raise result
        return result

    async def scalar(self, statement):
        return self._next(statement)

    async def execute(self, statement):
        value = self._next(statement)
        return SimpleNamespace(scalar_one=lambda: value)

    async def commit(self):
        self.commits += 1


def row(**overrides):
    values = {
        "user_id": USER_ID,
        "category_id": "cafe",
        "report_type": "휴게음식점",
        "conditions": ["franchise"],
        "done": ["building-use", "lease-contract"],
        "created_at": NOW,
        "updated_at": NOW,
    }
    return SimpleNamespace(**{**values, **overrides})


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def signed_in():
    """로그인한 사용자(약관 동의). 가짜 세션은 `use_db`로 정한다."""
    app.dependency_overrides[get_login_user] = lambda: LoginUser(USER_ID, uuid.uuid4(), True)
    yield
    app.dependency_overrides.clear()


@pytest.fixture
def use_db(signed_in):
    holder = {}

    def use(*results):
        holder["db"] = FakeDb(*results)

        async def fake_db():
            yield holder["db"]

        app.dependency_overrides[get_db] = fake_db
        return holder["db"]

    yield use
    app.dependency_overrides.clear()


# --- 명세 ---


@pytest.mark.parametrize(
    ("method", "statuses"),
    [
        ("get", {"200", "401", "403", "429", "503"}),
        ("put", {"200", "401", "403", "422", "429", "503"}),
        ("delete", {"204", "401", "403", "429", "503"}),
    ],
)
def test_spec_lists_status_codes_and_bearer_auth(method, statuses):
    operation = app.openapi()["paths"][URL][method]

    assert set(operation["responses"]) == statuses
    assert operation["security"] == [{"HTTPBearer": []}]


def test_spec_has_fields():
    schemas = app.openapi()["components"]["schemas"]
    request = schemas["ChecklistRecordRequest"]
    record = schemas["ChecklistRecord"]

    assert set(request["required"]) == {"category_id", "report_type", "conditions", "done"}
    assert set(record["required"]) == {
        "category_id",
        "report_type",
        "conditions",
        "done",
        "updated_at",
    }
    assert request["properties"]["conditions"]["maxItems"] == 20
    assert request["properties"]["done"]["maxItems"] == 200


def test_checklist_routes_are_not_public():
    from tests.test_conventions import PUBLIC_ROUTES

    assert not {path for _, path in PUBLIC_ROUTES if path.startswith("/checklist-record")}


# --- 인증 ---


@pytest.mark.parametrize("method", ["GET", "PUT", "DELETE"])
@pytest.mark.parametrize("header", [None, "Basic abc", "Bearer"])
def test_requires_bearer_token(client, method, header):
    headers = {"Authorization": header} if header else {}
    response = client.request(method, URL, headers=headers, json=BODY if method == "PUT" else None)

    assert response.status_code == 401
    assert response.json()["code"] == "unauthorized"


@pytest.mark.parametrize("method", ["GET", "PUT", "DELETE"])
def test_unconsented_user_gets_403(client, method):
    app.dependency_overrides[get_login_user] = lambda: LoginUser(USER_ID, uuid.uuid4(), False)
    try:
        response = client.request(method, URL, headers=AUTH, json=BODY if method == "PUT" else None)
    finally:
        app.dependency_overrides.clear()

    assert (response.status_code, response.json()["code"]) == (403, "terms_not_agreed")


# --- A35 ---


def test_get_returns_null_when_no_record(client, use_db):
    use_db(None)

    response = client.get(URL, headers=AUTH)

    assert response.status_code == 200
    assert response.json() == {"record": None}


def test_get_returns_saved_record(client, use_db):
    use_db(row())

    response = client.get(URL, headers=AUTH)

    assert response.status_code == 200
    assert response.json() == {
        "record": {**BODY, "updated_at": "2026-12-02T00:00:00Z"},
    }


# --- A36 ---


def test_put_saves_and_returns_the_record(client, use_db):
    db = use_db("cafe", row())

    response = client.put(URL, headers=AUTH, json=BODY)

    assert response.status_code == 200
    assert response.json() == {"record": {**BODY, "updated_at": "2026-12-02T00:00:00Z"}}
    assert db.commits == 1


def test_put_is_scoped_to_the_signed_in_user(client, use_db):
    db = use_db("cafe", row())

    client.put(URL, headers=AUTH, json={**BODY, "user_id": str(uuid.uuid4())})

    insert = db.statements[1]
    assert insert.compile().params["user_id"] == USER_ID


def test_put_removes_duplicates_and_sorts_done(client, use_db):
    db = use_db("cafe", row())

    client.put(
        URL,
        headers=AUTH,
        json={**BODY, "conditions": ["staff", "franchise", "staff"], "done": ["b-2", "a-1", "b-2"]},
    )

    params = db.statements[1].compile().params
    assert params["conditions"] == ["staff", "franchise"]
    assert params["done"] == ["a-1", "b-2"]


def test_put_rejects_unknown_category(client, use_db):
    db = use_db(None)

    response = client.put(URL, headers=AUTH, json={**BODY, "category_id": "unknown"})

    assert (response.status_code, response.json()["code"]) == (422, "validation_error")
    assert db.commits == 0


@pytest.mark.parametrize(
    "change",
    [
        {"report_type": "주점"},
        {"report_type": None, "category_id": ""},
        {"conditions": ["Bad Key"]},
        {"conditions": [f"k{i}" for i in range(21)]},
        {"done": ["UPPER"]},
        {"done": ["a" * 65]},
        {"done": [f"item-{i}" for i in range(201)]},
        {"done": "building-use"},
    ],
)
def test_put_rejects_invalid_input(client, use_db, change):
    db = use_db()

    response = client.put(URL, headers=AUTH, json={**BODY, **change})

    assert (response.status_code, response.json()["code"]) == (422, "validation_error")
    assert db.statements == []


def test_put_rejects_missing_fields(client, use_db):
    use_db()

    response = client.put(URL, headers=AUTH, json={"category_id": "cafe"})

    assert response.status_code == 422


def test_put_accepts_null_report_type(client, use_db):
    use_db("cafe", row(report_type=None))

    response = client.put(URL, headers=AUTH, json={**BODY, "report_type": None})

    assert response.status_code == 200
    assert response.json()["record"]["report_type"] is None


def test_put_twice_gives_the_same_result(client, use_db):
    use_db("cafe", row(), "cafe", row())
    first = client.put(URL, headers=AUTH, json=BODY)
    app.dependency_overrides.pop(get_db)
    use_db("cafe", row())

    second = client.put(URL, headers=AUTH, json=BODY)

    assert first.json() == second.json()


# --- A37 ---


@pytest.mark.parametrize("existing", [True, False])
def test_delete_returns_204_with_or_without_record(client, use_db, existing):
    db = use_db(object() if existing else None)

    response = client.delete(URL, headers=AUTH)

    assert (response.status_code, response.content) == (204, b"")
    assert response.headers["Cache-Control"] == "no-store"
    assert db.commits == 1


def test_delete_only_touches_the_signed_in_users_record(client, use_db):
    db = use_db(None)

    client.delete(URL, headers=AUTH)

    assert db.statements[0].compile().params["user_id_1"] == USER_ID


# --- 서비스 ---


def test_get_record_uses_only_the_given_user():
    db = FakeDb(None)

    result = asyncio.run(service.get_record(db, USER_ID))

    assert result.record is None
    assert db.statements[0].compile().params["user_id_1"] == USER_ID


def test_service_rejects_inactive_category():
    db = FakeDb(None)

    with pytest.raises(AppError) as caught:
        asyncio.run(service.put_record(db, USER_ID, ChecklistRecordRequest(**BODY)))

    assert caught.value.code == "validation_error"
    assert db.commits == 0
