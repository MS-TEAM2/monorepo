"""생존 모델 파일의 해시 확인(SCRUM-214). 실제 DB의 등록 행 대조는 test_model_registry_db.py."""

import asyncio
import hashlib
import logging
import threading
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from app.config import settings
from app.deps import LoginUser, get_db, get_login_user
from app.diagnoses import service
from app.errors import AppError
from app.main import app

CONTENT = b"model-file"
SECRET = "postgresql://user:secret-password@db.example.com/app"


class FakeModel:
    version = "logistic-a"


class Registry:
    """세션 팩토리 대신 쓴다. `answers`를 순서대로 돌려주고 예외는 던진다."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.statements = []
        self.open = 0

    def __call__(self):
        return self

    async def __aenter__(self):
        self.open += 1
        return self

    async def __aexit__(self, *exc):
        self.open -= 1

    async def scalar(self, statement):
        self.statements.append(statement)
        await asyncio.sleep(0)
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer


def db_error() -> OperationalError:
    return OperationalError(f"SELECT {SECRET}", {}, Exception(SECRET))


@pytest.fixture
def model_file(tmp_path):
    path = tmp_path / "survival.joblib"
    path.write_bytes(CONTENT)
    return path


@pytest.fixture
def loads(monkeypatch):
    """모델 로드를 대신하고 부른 스레드를 남긴다."""
    calls = []

    def fake_load(path):
        calls.append(threading.get_ident())
        return FakeModel()

    monkeypatch.setattr(service, "load_survival_model", fake_load)
    return calls


def test_registered_file_is_loaded_outside_event_loop_after_session_closes(model_file, monkeypatch):
    registry = Registry("row-id")
    seen = []

    def fake_load(path):
        seen.append((threading.get_ident(), registry.open))
        return FakeModel()

    monkeypatch.setattr(service, "load_survival_model", fake_load)
    verified = service.VerifiedSurvivalModel(model_file, registry)

    model = asyncio.run(verified.get())

    assert isinstance(model, FakeModel)
    [(thread, open_sessions)] = seen
    assert thread != threading.get_ident()
    assert open_sessions == 0
    [statement] = registry.statements
    assert hashlib.sha256(CONTENT).hexdigest() in statement.compile().params.values()
    # 사용 모델 지정 여부는 조건이 아니다.
    assert "is_active" not in str(statement)


def test_unregistered_file_is_never_loaded_and_not_rechecked(model_file, loads, caplog):
    registry = Registry(None)
    verified = service.VerifiedSurvivalModel(model_file, registry)

    async def twice():
        return await verified.get(), await verified.get()

    assert asyncio.run(twice()) == (None, None)
    assert loads == []
    assert len(registry.statements) == 1
    assert hashlib.sha256(CONTENT).hexdigest() in caplog.text


def test_missing_file_does_not_query_database(tmp_path, loads):
    registry = Registry()
    verified = service.VerifiedSurvivalModel(tmp_path / "missing.joblib", registry)

    assert asyncio.run(verified.get()) is None
    assert (registry.statements, loads) == ([], [])


def test_file_without_database_url_is_not_loaded(model_file, loads, caplog):
    verified = service.VerifiedSurvivalModel(model_file, None)

    assert asyncio.run(verified.get()) is None
    assert loads == []
    assert caplog.records[-1].levelno == logging.WARNING


@pytest.mark.parametrize("failure", [db_error(), TimeoutError(), OSError(SECRET)])
def test_database_failure_is_503_then_next_call_rechecks(model_file, loads, caplog, failure):
    verified = service.VerifiedSurvivalModel(model_file, Registry(failure, failure, "row-id"))

    async def scenario():
        assert await verified.check() is False
        with pytest.raises(AppError) as error:
            await verified.get()
        assert (error.value.status, error.value.code) == (503, "service_unavailable")
        assert loads == []
        return await verified.get()

    assert isinstance(asyncio.run(scenario()), FakeModel)
    assert len(loads) == 1
    assert "secret-password" not in caplog.text


def test_slow_database_times_out(model_file, loads, monkeypatch):
    class Hanging(Registry):
        async def scalar(self, statement):
            await asyncio.sleep(10)

    monkeypatch.setattr(service, "MODEL_CHECK_TIMEOUT_SECONDS", 0.01)

    assert asyncio.run(service.VerifiedSurvivalModel(model_file, Hanging()).check()) is False
    assert loads == []


def test_concurrent_calls_share_one_successful_check(model_file, loads):
    registry = Registry("row-id")
    verified = service.VerifiedSurvivalModel(model_file, registry)

    async def together():
        return await asyncio.gather(*(verified.get() for _ in range(5)))

    models = asyncio.run(together())

    assert len({id(model) for model in models}) == 1
    assert (len(registry.statements), len(loads)) == (1, 1)


def test_calls_waiting_on_a_failed_check_do_not_retry_one_by_one(model_file, loads):
    registry = Registry(db_error(), "row-id")
    verified = service.VerifiedSurvivalModel(model_file, registry)

    async def together():
        return await asyncio.gather(*(verified.get() for _ in range(5)), return_exceptions=True)

    results = asyncio.run(together())

    assert [type(result) for result in results] == [AppError] * 5
    assert len(registry.statements) == 1


def test_loaded_sha256_is_set_only_after_the_file_is_loaded(model_file, loads):
    verified = service.VerifiedSurvivalModel(model_file, Registry(db_error(), "row-id"))

    async def scenario():
        assert await verified.check() is False
        assert verified.loaded_sha256 is None
        await verified.get()

    asyncio.run(scenario())

    assert verified.loaded_sha256 == hashlib.sha256(CONTENT).hexdigest()


def test_loaded_sha256_stays_empty_for_unregistered_file(model_file, loads):
    verified = service.VerifiedSurvivalModel(model_file, Registry(None))

    asyncio.run(verified.check())

    assert verified.loaded_sha256 is None


def test_loaded_sha256_stays_empty_when_load_fails(model_file, monkeypatch):
    def broken_load(path):
        raise ValueError("broken")

    monkeypatch.setattr(service, "load_survival_model", broken_load)
    verified = service.VerifiedSurvivalModel(model_file, Registry("row-id"))

    with pytest.raises(ValueError):
        asyncio.run(verified.check())

    assert verified.loaded_sha256 is None


# ---------- 앱 연결 ----------


@pytest.fixture
def app_with_unreachable_db(model_file, loads, monkeypatch):
    """접속할 수 없는 DB 주소로 앱을 시작한다. 포트 1에는 아무것도 없다."""
    monkeypatch.setattr(settings, "survival_model_path", model_file)
    monkeypatch.setattr(settings, "database_url", "postgresql://u:p@127.0.0.1:1/none")
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()


def diagnosis_body() -> dict:
    return {
        "address": "예시 주소",
        "lat": 37.585,
        "lng": 126.965,
        "category_id": "cafe",
        "costs": {
            "monthly_rent": 2_500_000,
            "rent_vat_included": False,
            "management_fee": 300_000,
            "labor_cost": 3_000_000,
            "other_fixed_cost": 1_200_000,
            "variable_cost_rate": 0.4,
        },
    }


def test_server_starts_when_database_is_unreachable(app_with_unreachable_db, loads):
    response = app_with_unreachable_db.get("/health")

    assert response.status_code == 200
    assert response.json()["survival_model_sha256"] is None
    assert loads == []


def test_health_shows_loaded_hash_without_rechecking(app_with_unreachable_db, monkeypatch):
    verified = service.VerifiedSurvivalModel(settings.survival_model_path, Registry("row-id"))
    asyncio.run(verified.check())
    monkeypatch.setattr(app.state, "survival_model", verified)

    response = app_with_unreachable_db.get("/health")

    assert response.json()["survival_model_sha256"] == hashlib.sha256(CONTENT).hexdigest()
    assert len(verified.session_factory.statements) == 1


def test_diagnosis_is_503_and_not_saved_while_model_is_unverified(app_with_unreachable_db, loads):
    class UntouchedDb:
        def __getattr__(self, name):
            raise AssertionError(f"확인 전에 진단 DB를 썼습니다: {name}")

    async def fake_db():
        yield UntouchedDb()

    app.dependency_overrides[get_db] = fake_db
    app.dependency_overrides[get_login_user] = lambda: LoginUser(uuid.uuid4(), uuid.uuid4(), True)

    response = app_with_unreachable_db.post("/api/v1/diagnoses", json=diagnosis_body())

    assert response.status_code == 503
    assert response.json()["code"] == "service_unavailable"
    assert loads == []


def test_request_without_token_does_not_recheck(app_with_unreachable_db, monkeypatch):
    checks = []

    async def record():
        checks.append(1)
        return True

    monkeypatch.setattr(app.state.survival_model, "check", record)

    response = app_with_unreachable_db.post("/api/v1/diagnoses", json=diagnosis_body())

    assert response.status_code == 401
    assert checks == []
