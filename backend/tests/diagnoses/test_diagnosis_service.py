"""진단 생성·목록·조회(A09–A11)의 업무 규칙. 쿼리의 실제 동작은 test_diagnosis_db.py."""

import base64
import logging
import threading
import uuid
from contextlib import asynccontextmanager
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import SQLAlchemyError

from ai_core.survival.contract import (
    LocationHistory,
    SurvivalQuery,
    SurvivalResult,
    WindowHistory,
)
from ai_core.survival.examples import EXAMPLE_INSUFFICIENT_DATA, EXAMPLE_SURVIVAL_RESULT
from ai_core.survival.features import HistorySpec
from app.auth import service as auth_service
from app.config import Settings
from app.deps import LoginUser, get_db, get_login_user
from app.diagnoses import service
from app.diagnoses.dependencies import get_survival_model
from app.diagnoses.models import Diagnosis, Simulation
from app.errors import AppError
from app.explore.service import FoundRegion
from app.main import app

LIST = "/api/v1/diagnoses"
USER_ID = uuid.UUID("00000000-0000-4000-8000-0000000000a1")
DETAIL = f"{LIST}/00000000-0000-4000-8000-000000000001"
AUTH = {"Authorization": "Bearer secret-token"}
COSTS = {
    "deposit": 30_000_000,
    "monthly_rent": 2_500_000,
    "rent_vat_included": False,
    "management_fee": 300_000,
    "labor_cost": 3_000_000,
    "other_fixed_cost": 1_200_000,
    "variable_cost_rate": 0.4,
    "expected_monthly_sales": 13_000_000,
    "key_money": 0,
    "facility_cost": 0,
}
BODY = {
    "address": "비밀 주소 1",
    "lat": 37.585123,
    "lng": 126.965123,
    "category_id": "cafe",
    "area_sqm": 33.0,
    "costs": COSTS,
}

# 기준선 모드: 12개월도 업종 기준선이고 요인이 없다.
BASELINE_RESULT = replace(
    EXAMPLE_SURVIVAL_RESULT,
    model_version="km-test",
    points=(
        replace(
            EXAMPLE_SURVIVAL_RESULT.points[0],
            method="km_baseline",
            scope="seoul_category",
            probability=0.84,
        ),
        *EXAMPLE_SURVIVAL_RESULT.points[1:],
    ),
    factors=(),
)


class FixedModel:
    version = "test"

    def __init__(self, result: SurvivalResult):
        self.result = result
        self.queries: list[SurvivalQuery] = []
        self.threads: list[int] = []

    def predict_survival(self, query: SurvivalQuery) -> SurvivalResult:
        self.queries.append(query)
        self.threads.append(threading.get_ident())
        return self.result


class FakeResult:
    def __init__(self, rows):
        self.rows = rows

    def one_or_none(self):
        return self.rows[0] if self.rows else None

    def all(self):
        return self.rows


class FakeDb:
    """`execute`·`scalar` 결과를 호출 순서대로 돌려준다. 예외를 넣으면 던진다."""

    def __init__(self, *results):
        self.results = list(results)
        self.added = []
        self.events = []
        self.commit_error: Exception | None = None

    def _next(self):
        result = self.results.pop(0)
        if isinstance(result, Exception):
            raise result
        return result

    async def execute(self, statement):
        return FakeResult(self._next())

    async def scalar(self, statement):
        return self._next()

    def add(self, row):
        self.added.append(row)

    async def flush(self):
        self.events.append(f"flush:{len(self.added)}")

    async def commit(self):
        if self.commit_error:
            raise self.commit_error
        self.events.append("commit")

    async def rollback(self):
        self.events.append("rollback")


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def setup(model=None, *results) -> FakeDb:
    db = FakeDb(*results)

    async def fake_db():
        yield db

    app.dependency_overrides[get_db] = fake_db
    app.dependency_overrides[get_login_user] = lambda: LoginUser(USER_ID, uuid.uuid4(), True)
    app.dependency_overrides[get_survival_model] = lambda: model
    return db


@pytest.fixture(autouse=True)
def shared_side_session(monkeypatch):
    """나눠 쓰는 읽기 세션 자리에도 같은 가짜 DB를 넣는다(SCRUM-399)."""

    @asynccontextmanager
    async def side_session(db):
        yield db

    monkeypatch.setattr(service, "side_session", side_session)


@pytest.fixture(autouse=True)
def region(monkeypatch):
    """업종 확인과 행정동 판정(explore)을 대신한다."""
    found = {"region": FoundRegion("11110515", "청운효자동", "종로구")}

    async def find_region(db, lat, lng):
        return found["region"]

    async def requested_categories(db, requested):
        if requested != ["cafe"]:
            raise AppError(422, "validation_error", "지원하지 않는 업종이 있습니다")
        return requested

    monkeypatch.setattr(service.explore_service, "find_region", find_region)
    monkeypatch.setattr(service.explore_service, "requested_categories", requested_categories)
    return found


STORES_BASE_DATE = date(2026, 11, 6)
SPOT_STORE = {
    "source": "general",
    "name": "가상식당",
    "source_type": "한식",
    "category_id": "korean",
    "licensed_on": date(2020, 1, 1),
    "closed_on": date(2020, 6, 1),
    "road_address": None,
    "lot_address": None,
    "lat": BODY["lat"],
    "lon": BODY["lng"],
}


@pytest.fixture(autouse=True)
def licenses(monkeypatch):
    """자리 이력에 읽는 매장(explore)을 대신한다."""
    data = {"base_date": STORES_BASE_DATE, "stores": [SPOT_STORE], "calls": []}

    async def all_licenses_base_date(db, sources):
        data["calls"].append(("base_date", sorted(sources)))
        return data["base_date"]

    async def licenses_near(db, lat, lng, radius, licensed_before):
        data["calls"].append(("near", radius, licensed_before))
        return data["stores"]

    monkeypatch.setattr(service.explore_service, "all_licenses_base_date", all_licenses_base_date)
    monkeypatch.setattr(service.explore_service, "licenses_near", licenses_near)
    return data


@pytest.fixture
def history_enabled(monkeypatch):
    monkeypatch.setattr(service.settings, "survival_location_history", True)


def create(client, **changes):
    return client.post(LIST, json={**BODY, **changes}, headers=AUTH)


# A09


def test_baseline_mode_saves_diagnosis_with_initial_simulation(client):
    model = FixedModel(BASELINE_RESULT)
    # 모델 버전 조회 결과
    db = setup(model, None)

    response = create(client)

    assert response.status_code == 201, response.text
    data = response.json()
    assert data["survival"]["available"] is True
    first = data["survival"]["points"][0]
    assert (first["method"], first["scope"]) == ("km_baseline", "seoul_category")
    assert data["factors"] == []
    assert (data["dong_code"], data["dong_name"], data["gu_name"]) == (
        "11110515",
        "청운효자동",
        "종로구",
    )
    assert data["costs"] == COSTS
    simulation = data["simulation"]
    assert simulation["source"] == "initial"
    assert simulation["break_even_sales"] == 11_666_667
    assert simulation["monthly_profit"] == 800_000
    assert simulation["affordable_rent"] == 3_300_000
    assert (simulation["estimated_loss"], simulation["assumptions"]) == (None, [])
    assert data["contracts"] == []
    assert data["data_basis"] == {
        "stores": None,
        "commercial_quarter": None,
        "population_quarter": None,
    }

    diagnosis, initial = db.added
    assert isinstance(diagnosis, Diagnosis) and isinstance(initial, Simulation)
    # 진단을 먼저 넣고, 두 행을 한 번의 커밋으로 저장한다.
    assert db.events == ["rollback", "flush:1", "commit"]
    assert (diagnosis.user_id, initial.diagnosis_id) == (USER_ID, diagnosis.id)
    assert (str(diagnosis.id), str(initial.id)) == (data["id"], simulation["id"])
    assert diagnosis.expires_at - diagnosis.created_at == timedelta(days=30)
    assert diagnosis.cost_input == COSTS
    assert diagnosis.survival_result == data["survival"]
    assert (diagnosis.factors, diagnosis.data_basis) == ([], data["data_basis"])
    assert initial.source == "initial"
    assert initial.inputs == {"costs": COSTS, "exit": None, "applied_terms": []}


def test_location_history_is_off_by_default():
    assert Settings.model_fields["survival_location_history"].default is False


def test_history_off_reads_no_stores_and_passes_no_history(client, licenses, monkeypatch):
    """꺼져 있으면 모델과 면적이 있어도 좌표 주변 매장을 읽지 않는다 (SCRUM-272)."""
    monkeypatch.setattr(service.settings, "survival_location_history", False)
    model = FixedModel(BASELINE_RESULT)
    db = setup(model, None)

    response = create(client)

    assert response.status_code == 201
    [query] = model.queries
    assert (query.area_sqm, query.location_history) == (33.0, None)
    assert licenses["calls"] == []
    assert response.json()["data_basis"]["stores"] is None
    assert db.added[0].data_basis["stores"] is None


def test_model_input_has_no_costs_and_has_location_history(client, licenses, history_enabled):
    model = FixedModel(BASELINE_RESULT)
    setup(model, None)

    create(client)

    [query] = model.queries
    assert (query.category_id, query.dong_code, query.area_sqm) == ("cafe", "11110515", 33.0)
    assert (query.lat, query.lng) == (BODY["lat"], BODY["lng"])
    assert query.location_history == LocationHistory(1, 0, 1)
    assert licenses["calls"] == [
        ("base_date", ["bakery", "general", "rest"]),
        ("near", 10.0, query.as_of),
    ]


def test_history_follows_model_spec(client, licenses, history_enabled):
    """모델 파일에 반경·창이 있으면(SCRUM-279) 그 값으로 후보를 읽고 창 이력을 센다."""
    model = FixedModel(BASELINE_RESULT)
    model.history_spec = HistorySpec(10.0, 12)
    setup(model, None)

    create(client)

    [query] = model.queries
    assert isinstance(query.location_history, WindowHistory)
    assert licenses["calls"][-1] == ("near", 15.0, query.as_of)


@pytest.mark.parametrize(("model", "area"), [(None, 33.0), (FixedModel(BASELINE_RESULT), None)])
def test_stores_are_not_read_without_model_or_area(client, licenses, history_enabled, model, area):
    setup(model, None)

    assert create(client, area_sqm=area).status_code == 201
    assert licenses["calls"] == []


def test_no_history_when_a_license_source_never_succeeded(client, licenses, history_enabled):
    licenses["base_date"] = None
    model = FixedModel(BASELINE_RESULT)
    setup(model, None)

    response = create(client)

    assert model.queries[0].location_history is None
    assert [call[0] for call in licenses["calls"]] == ["base_date"]
    assert response.json()["data_basis"]["stores"] is None


@pytest.mark.parametrize(
    ("result", "stores"),
    [(EXAMPLE_SURVIVAL_RESULT, "2026-11-06"), (BASELINE_RESULT, None)],
)
def test_stores_basis_only_when_history_is_used(client, history_enabled, result, stores):
    db = setup(FixedModel(result), None)

    response = create(client)

    assert response.json()["data_basis"]["stores"] == stores
    assert db.added[0].data_basis["stores"] == stores


def test_inference_runs_outside_event_loop_thread(client):
    model = FixedModel(BASELINE_RESULT)
    setup(model, None)
    loop_thread = client.portal.call(threading.get_ident)

    create(client)

    assert model.threads and model.threads[0] != loop_thread


@pytest.mark.parametrize(
    ("model", "reason"),
    [
        (None, "model_not_ready"),
        (FixedModel(EXAMPLE_INSUFFICIENT_DATA), "insufficient_data"),
    ],
)
def test_unavailable_survival_still_returns_profit(client, model, reason):
    db = setup(model)

    response = create(client)

    assert response.status_code == 201, response.text
    data = response.json()
    assert data["survival"] == {
        "available": False,
        "model_version": None,
        "points": [],
        "interval_level": None,
        "sample_size": None,
        "reason": reason,
    }
    assert data["factors"] == []
    assert data["simulation"]["monthly_profit"] == 800_000
    assert db.added[0].model_version_id is None


@pytest.mark.parametrize("found", [uuid.UUID("00000000-0000-4000-8000-0000000000c1"), None])
def test_model_version_id_only_for_registered_version(client, found):
    db = setup(FixedModel(EXAMPLE_SURVIVAL_RESULT), found)

    response = create(client)

    assert response.status_code == 201, response.text
    assert db.added[0].model_version_id == found
    assert response.json()["factors"] == [
        {"name": "같은 위치의 1년 내 폐업 이력", "direction": "risk", "contribution": 0.03}
    ]


def test_without_expected_sales_profit_is_null(client):
    setup()

    response = create(client, costs={**COSTS, "expected_monthly_sales": None})

    simulation = response.json()["simulation"]
    assert simulation["break_even_sales"] == 11_666_667
    assert (simulation["monthly_profit"], simulation["affordable_rent"]) == (None, None)


@pytest.mark.parametrize(("area", "saved"), [(33.125, 33.13), (33.0, 33.0), (None, None)])
def test_area_is_rounded_like_the_column(client, area, saved):
    model = FixedModel(BASELINE_RESULT)
    db = setup(model, None)

    response = create(client, area_sqm=area)

    assert response.json()["area_sqm"] == saved
    assert model.queries[0].area_sqm == saved
    assert db.added[0].area_sqm == (None if saved is None else Decimal(str(saved)))


def test_outside_seoul_is_400_and_saves_nothing(client, region):
    region["region"] = None
    db = setup()

    response = create(client)

    assert (response.status_code, response.json()["code"]) == (400, "out_of_service_area")
    assert db.added == []


def test_unknown_category_is_422_and_saves_nothing(client):
    db = setup()

    response = create(client, category_id="convenience_store")

    assert (response.status_code, response.json()["code"]) == (422, "validation_error")
    assert db.added == []


def test_database_failure_on_save_is_503_and_rolls_back(client, caplog):
    db = setup()
    db.commit_error = SQLAlchemyError("secret-database-detail")

    with caplog.at_level(logging.DEBUG):
        response = create(client)

    assert (response.status_code, response.json()["code"]) == (503, "service_unavailable")
    assert db.events[-1] == "rollback"
    for secret in ("secret-database-detail", "비밀 주소", "37.585123", "secret-token"):
        assert secret not in response.text
        assert secret not in caplog.text


def test_real_login_dependency_marks_response_no_store(client, monkeypatch):
    setup(None, [], 0)
    del app.dependency_overrides[get_login_user]

    async def find_login(db, token, now):
        return USER_ID, uuid.uuid4(), True

    monkeypatch.setattr(auth_service, "find_login", find_login)

    response = client.get(LIST, headers=AUTH)

    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"


# A10·A11


def list_row(index: int, total: int = 3):
    created_at = datetime(2026, 11, 30, tzinfo=UTC) - timedelta(minutes=index)
    return type(
        "Row",
        (),
        {
            "id": uuid.UUID(int=index + 1),
            "address": f"주소 {index}",
            "category_id": "cafe",
            "dong_name": "청운효자동",
            "created_at": created_at,
            "expires_at": created_at + timedelta(days=30),
            # 전체 개수는 목록과 같은 문장의 열로 읽는다(SCRUM-396).
            "total": total,
        },
    )()


def test_list_returns_next_cursor_only_when_more_rows_exist(client):
    rows = [list_row(i) for i in range(3)]
    setup(None, rows, rows[2:])

    first = client.get(f"{LIST}?limit=2", headers=AUTH).json()
    second = client.get(
        LIST, params={"limit": 2, "cursor": first["next_cursor"]}, headers=AUTH
    ).json()

    assert [item["address"] for item in first["items"]] == ["주소 0", "주소 1"]
    assert service.decode_cursor(first["next_cursor"]) == (rows[1].created_at, rows[1].id)
    assert [item["address"] for item in second["items"]] == ["주소 2"]
    assert second["next_cursor"] is None
    # 전체 개수는 쪽과 관계없이 같은 값이다.
    assert (first["total"], second["total"]) == (3, 3)


def test_empty_list(client):
    setup(None, [], 0)

    response = client.get(LIST, headers=AUTH)

    assert response.json() == {"items": [], "next_cursor": None, "total": 0}


def encoded(text: str) -> str:
    return base64.urlsafe_b64encode(text.encode()).decode()


@pytest.mark.parametrize(
    "cursor",
    [
        "",
        "abc",
        "!!!!",
        "한글",
        encoded("no-separator"),
        encoded("not-a-date|00000000-0000-4000-8000-000000000001"),
        encoded("2026-11-30T00:00:00+00:00|not-a-uuid"),
        # 시간대가 없으면 받지 않는다.
        encoded("2026-11-30T00:00:00|00000000-0000-4000-8000-000000000001"),
    ],
)
def test_invalid_cursor_is_422(client, cursor):
    setup()

    response = client.get(LIST, params={"cursor": cursor}, headers=AUTH)

    assert (response.status_code, response.json()["code"]) == (422, "validation_error")


def test_other_users_or_missing_diagnosis_is_404(client):
    # 소유·삭제 요청·만료 조건이 한 쿼리에 있어 결과가 없다. 조건 자체는 DB 테스트에서 확인한다.
    # 상세는 진단과 연결 계약을 동시에 읽어 둘 다 결과를 준비한다.
    setup(None, [], [])

    response = client.get(DETAIL, headers=AUTH)

    assert (response.status_code, response.json()["code"]) == (404, "not_found")


@pytest.mark.parametrize("url", [LIST, DETAIL])
def test_read_database_failure_is_503(client, url):
    setup(None, SQLAlchemyError("secret-database-detail"))

    response = client.get(url, headers=AUTH)

    assert (response.status_code, response.json()["code"]) == (503, "service_unavailable")
    assert "secret-database-detail" not in response.text
