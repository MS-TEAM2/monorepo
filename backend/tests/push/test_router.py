"""푸시 기기·설정 API(A43~A46) 명세와 라우트의 동작."""

import uuid

import pytest
from fastapi.testclient import TestClient

from app.deps import LoginUser, get_db, get_login_user
from app.errors import AppError
from app.main import app
from app.push import service
from app.push.schemas import PushSettingsResponse

DEVICES = "/api/v1/push-devices"
SETTINGS = "/api/v1/push-settings"
USER_ID = uuid.UUID("00000000-0000-4000-8000-000000000010")
TOKEN = "ExponentPushToken[abcdefghijklmnopqrstuv]"
HEADERS = {"Authorization": "Bearer any-token"}


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def signed_in():
    app.dependency_overrides[get_login_user] = lambda: LoginUser(USER_ID, uuid.uuid4(), True)

    async def fake_db():
        yield object()

    app.dependency_overrides[get_db] = fake_db
    yield
    app.dependency_overrides.clear()


@pytest.mark.parametrize(
    ("url", "method", "statuses"),
    [
        (DEVICES, "put", {"204", "401", "403", "422", "429", "503"}),
        (DEVICES, "delete", {"204", "401", "403", "422", "429", "503"}),
        (SETTINGS, "get", {"200", "401", "403", "429", "503"}),
        (SETTINGS, "patch", {"200", "401", "403", "404", "422", "429", "503"}),
    ],
)
def test_spec_lists_status_codes_and_bearer_auth(url, method, statuses):
    operation = app.openapi()["paths"][url][method]

    assert set(operation["responses"]) == statuses
    assert operation["security"] == [{"HTTPBearer": []}]


def test_spec_has_fields():
    schemas = app.openapi()["components"]["schemas"]

    assert schemas["PushDeviceRequest"]["properties"]["platform"]["const"] == "ios"
    assert set(schemas["PushDeviceRequest"]["required"]) == {"expo_push_token", "platform"}
    assert set(schemas["PushSettingsResponse"]["required"]) == {"registered", "hourly_reminder"}


@pytest.mark.parametrize(
    ("method", "url", "body"),
    [
        ("PUT", DEVICES, {"expo_push_token": TOKEN, "platform": "ios"}),
        ("DELETE", DEVICES, {"expo_push_token": TOKEN}),
        ("GET", SETTINGS, None),
        ("PATCH", SETTINGS, {"hourly_reminder": False}),
    ],
)
@pytest.mark.parametrize("header", [None, "Basic abc", "Bearer"])
def test_requires_bearer_token(client, method, url, body, header):
    headers = {"Authorization": header} if header else {}

    response = client.request(method, url, json=body, headers=headers)

    assert response.status_code == 401
    assert response.json()["code"] == "unauthorized"


def test_register_device_returns_204_and_passes_the_token(client, signed_in, monkeypatch):
    calls = []

    async def fake_register(db, user_id, token, platform):
        calls.append((user_id, token, platform))

    monkeypatch.setattr(service, "register_device", fake_register)

    response = client.put(
        DEVICES, json={"expo_push_token": TOKEN, "platform": "ios"}, headers=HEADERS
    )

    assert (response.status_code, response.content) == (204, b"")
    assert response.headers["Cache-Control"] == "no-store"
    assert calls == [(USER_ID, TOKEN, "ios")]


@pytest.mark.parametrize(
    "body",
    [
        {"expo_push_token": TOKEN, "platform": "android"},
        {"expo_push_token": "not-a-token-not-a-token", "platform": "ios"},
        {"expo_push_token": TOKEN},
        {"platform": "ios"},
    ],
)
def test_register_device_rejects_bad_input(client, signed_in, body):
    response = client.put(DEVICES, json=body, headers=HEADERS)

    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"


def test_unregister_device_returns_204(client, signed_in, monkeypatch):
    calls = []

    async def fake_unregister(db, user_id, token):
        calls.append((user_id, token))

    monkeypatch.setattr(service, "unregister_device", fake_unregister)

    response = client.request("DELETE", DEVICES, json={"expo_push_token": TOKEN}, headers=HEADERS)

    assert response.status_code == 204
    assert calls == [(USER_ID, TOKEN)]


def test_get_settings(client, signed_in, monkeypatch):
    async def fake_get(db, user_id):
        return PushSettingsResponse(registered=True, hourly_reminder=True)

    monkeypatch.setattr(service, "get_settings", fake_get)

    response = client.get(SETTINGS, headers=HEADERS)

    assert response.status_code == 200
    assert response.json() == {"registered": True, "hourly_reminder": True}


def test_patch_settings_turns_the_reminder_off(client, signed_in, monkeypatch):
    calls = []

    async def fake_set(db, user_id, enabled):
        calls.append(enabled)
        return PushSettingsResponse(registered=True, hourly_reminder=enabled)

    monkeypatch.setattr(service, "set_hourly_reminder", fake_set)

    response = client.patch(SETTINGS, json={"hourly_reminder": False}, headers=HEADERS)

    assert response.json() == {"registered": True, "hourly_reminder": False}
    assert calls == [False]


def test_patch_settings_is_404_without_a_registered_device(client, signed_in, monkeypatch):
    async def fake_set(db, user_id, enabled):
        raise AppError(404, "not_found", "푸시를 받을 기기가 등록돼 있지 않습니다")

    monkeypatch.setattr(service, "set_hourly_reminder", fake_set)

    response = client.patch(SETTINGS, json={"hourly_reminder": True}, headers=HEADERS)

    assert (response.status_code, response.json()["code"]) == (404, "not_found")


def test_patch_settings_rejects_a_non_boolean(client, signed_in):
    response = client.patch(SETTINGS, json={"hourly_reminder": "maybe"}, headers=HEADERS)

    assert response.status_code == 422
