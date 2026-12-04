"""진단 API 명세(A09–A13)와 라우트의 입력·인증."""

import copy
import uuid

import pytest
from fastapi.testclient import TestClient

from ai_core.survival.examples import EXAMPLE_INSUFFICIENT_DATA, EXAMPLE_SURVIVAL_RESULT
from app.auth import service as auth_service
from app.deps import LoginUser, get_db, get_login_user
from app.diagnoses import service
from app.diagnoses.schemas import SimulationResponse
from app.errors import AppError
from app.main import app

LIST = "/api/v1/diagnoses"
DETAIL_PATH = "/api/v1/diagnoses/{diagnosis_id}"
DETAIL = "/api/v1/diagnoses/00000000-0000-4000-8000-000000000001"
AUTH = {"Authorization": "Bearer any"}

# API 명세서 A09 요청 예시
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
    "address": "예시 주소",
    "lat": 37.5665,
    "lng": 126.978,
    "category_id": "cafe",
    "area_sqm": 33.0,
    "costs": COSTS,
}
REQUIRED_COSTS = {
    "monthly_rent",
    "rent_vat_included",
    "labor_cost",
    "other_fixed_cost",
    "variable_cost_rate",
}
ZERO_DEFAULT_COSTS = ("deposit", "management_fee", "key_money", "facility_cost")
MONEY_FIELDS = (
    *ZERO_DEFAULT_COSTS,
    "monthly_rent",
    "labor_cost",
    "other_fixed_cost",
    "expected_monthly_sales",
)
MAX_AMOUNT = 10_000_000_000
SIMULATIONS_PATH = f"{DETAIL_PATH}/simulations"
SIMULATIONS = f"{DETAIL}/simulations"
BULK_DELETE = f"{LIST}/bulk-delete"
REQUESTS = [
    ("POST", LIST),
    ("GET", LIST),
    ("GET", DETAIL),
    ("POST", SIMULATIONS),
    ("DELETE", DETAIL),
    ("POST", BULK_DELETE),
]


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


USER_ID = uuid.UUID("00000000-0000-4000-8000-0000000000a1")
DIAGNOSIS_ID = uuid.UUID("00000000-0000-4000-8000-000000000001")
SIMULATION_RESULT = SimulationResponse(
    id=uuid.UUID("00000000-0000-4000-8000-000000000003"),
    source="user",
    break_even_sales=11_166_667,
    monthly_profit=1_100_000,
    affordable_rent=3_300_000,
    estimated_loss=12_500_000,
    assumptions=["권리금과 시설비를 회수하지 못함", "보증금은 전액 반환"],
)


@pytest.fixture
def signed_in():
    """로그인한 사용자와 가짜 DB 세션을 주입한다. 끝나면 비운다."""

    async def fake_db():
        yield object()

    app.dependency_overrides[get_db] = fake_db
    app.dependency_overrides[get_login_user] = lambda: LoginUser(USER_ID, uuid.uuid4(), True)
    yield
    app.dependency_overrides.clear()


class SimulateRecorder:
    def __init__(self) -> None:
        self.calls: list = []
        self.error: AppError | None = None


@pytest.fixture
def simulate(monkeypatch):
    """A13 서비스를 가짜로 바꿔 호출 인자와 오류 전달을 확인한다."""
    recorder = SimulateRecorder()

    async def fake(db, user_id, diagnosis_id, body):
        recorder.calls.append((user_id, diagnosis_id, body))
        if recorder.error is not None:
            raise recorder.error
        return SIMULATION_RESULT

    monkeypatch.setattr(service, "create_user_simulation", fake)
    return recorder


@pytest.fixture
def reached(monkeypatch):
    """A09–A11 서비스를 가짜로 바꿔, 입력 검증을 지난 요청만 도달하는지 확인한다."""
    calls: list[str] = []

    def stub(name):
        async def fake(*args):
            calls.append(name)
            raise AppError(503, "service_unavailable", "가짜 서비스")

        return fake

    for name in ("create_diagnosis", "list_diagnoses", "get_diagnosis", "delete_diagnoses"):
        monkeypatch.setattr(service, name, stub(name))
    return calls


def body(costs: dict | None = None, **changes) -> dict:
    result = copy.deepcopy(BODY)
    result.update(changes)
    result["costs"].update(costs or {})
    return result


def operation(url: str, method: str) -> dict:
    return app.openapi()["paths"][url][method]


def component(name: str) -> dict:
    return app.openapi()["components"]["schemas"][name]


def is_nullable(schema: dict) -> bool:
    return {"type": "null"} in schema.get("anyOf", [])


def response_model(name: str):
    from app.diagnoses import schemas

    return getattr(schemas, name)


@pytest.mark.parametrize(
    ("url", "method", "statuses"),
    [
        (LIST, "post", {"201", "400", "401", "403", "422", "429", "503"}),
        (LIST, "get", {"200", "401", "403", "422", "429", "503"}),
        (DETAIL_PATH, "get", {"200", "401", "403", "404", "422", "429", "503"}),
        (SIMULATIONS_PATH, "post", {"201", "401", "403", "404", "422", "429", "503"}),
        (DETAIL_PATH, "delete", {"202", "204", "401", "403", "404", "422", "429", "503"}),
        (f"{LIST}/bulk-delete", "post", {"200", "401", "403", "422", "429", "503"}),
    ],
)
def test_spec_lists_status_codes_and_bearer_auth(url, method, statuses):
    assert set(operation(url, method)["responses"]) == statuses
    assert operation(url, method)["security"] == [{"HTTPBearer": []}]


@pytest.mark.parametrize(
    ("url", "method", "status"), [(LIST, "post", "201"), (DETAIL_PATH, "get", "200")]
)
def test_create_and_detail_share_response_model(url, method, status):
    schema = operation(url, method)["responses"][status]["content"]["application/json"]["schema"]

    assert schema == {"$ref": "#/components/schemas/DiagnosisDetailResponse"}


def test_request_required_fields():
    assert set(component("DiagnosisCreateRequest")["required"]) == {
        "address",
        "lat",
        "lng",
        "category_id",
        "costs",
    }
    costs = component("DiagnosisCostsInput")
    assert set(costs["required"]) == REQUIRED_COSTS
    assert set(costs["properties"]) == set(COSTS)
    assert [costs["properties"][name]["default"] for name in ZERO_DEFAULT_COSTS] == [0, 0, 0, 0]


@pytest.mark.parametrize(
    ("model", "fields", "nullable"),
    [
        ("DiagnosisCosts", set(COSTS), {"expected_monthly_sales"}),
        (
            "SurvivalPointResponse",
            {"month", "method", "scope", "probability", "lower", "upper", "baseline"},
            {"lower", "upper", "baseline"},
        ),
        (
            "SurvivalResponse",
            {"available", "model_version", "points", "interval_level", "sample_size", "reason"},
            {"model_version", "interval_level", "sample_size", "reason"},
        ),
        ("FactorResponse", {"name", "direction", "contribution"}, set()),
        (
            "SimulationResponse",
            {
                "id",
                "source",
                "break_even_sales",
                "monthly_profit",
                "affordable_rent",
                "estimated_loss",
                "assumptions",
            },
            {"monthly_profit", "affordable_rent", "estimated_loss"},
        ),
        ("DiagnosisContractSummary", {"id", "status", "created_at"}, set()),
        (
            "DataBasis",
            {"stores", "commercial_quarter", "population_quarter"},
            {"stores", "commercial_quarter", "population_quarter"},
        ),
        (
            "DiagnosisDetailResponse",
            {
                "id",
                "address",
                "lat",
                "lng",
                "category_id",
                "dong_code",
                "dong_name",
                "gu_name",
                "area_sqm",
                "costs",
                "survival",
                "factors",
                "simulation",
                "contracts",
                "data_basis",
                "created_at",
                "expires_at",
            },
            {"area_sqm"},
        ),
        (
            "DiagnosisListItem",
            {"id", "address", "category_id", "dong_name", "created_at", "expires_at"},
            set(),
        ),
        ("DiagnosisListResponse", {"items", "next_cursor", "total"}, {"next_cursor"}),
    ],
)
def test_response_fields_are_always_present(model, fields, nullable):
    schema = component(model)

    # 값이 없어도 필드를 빼지 않으므로 모두 required다.
    assert set(schema["properties"]) == fields
    assert set(schema["required"]) == fields
    assert {name for name, prop in schema["properties"].items() if is_nullable(prop)} == nullable


def test_contract_status_excludes_canceling():
    status = component("DiagnosisContractSummary")["properties"]["status"]

    assert status["enum"] == ["processing", "needs_review", "confirmed", "failed"]


def test_list_parameters():
    found = {p["name"]: p for p in operation(LIST, "get")["parameters"]}

    assert set(found) == {"limit", "cursor"}
    limit = found["limit"]["schema"]
    assert (limit["minimum"], limit["maximum"], limit["default"]) == (1, 100, 20)
    assert found["cursor"]["required"] is False


@pytest.mark.parametrize("result", [EXAMPLE_SURVIVAL_RESULT, EXAMPLE_INSUFFICIENT_DATA])
def test_survival_contract_fits_response_schema(result):
    data = result.to_dict()

    survival = response_model("SurvivalResponse").model_validate(data["survival"])
    factors = [response_model("FactorResponse").model_validate(f) for f in data["factors"]]

    assert survival.model_dump() == data["survival"]
    assert [f.model_dump() for f in factors] == data["factors"]


def test_survival_enums_match_contract():
    from ai_core.survival import contract

    point = component("SurvivalPointResponse")["properties"]
    assert tuple(point["month"]["enum"]) == contract.HORIZON_MONTHS
    assert tuple(point["method"]["enum"]) == contract.METHODS
    assert tuple(point["scope"]["enum"]) == contract.SCOPES
    direction = component("FactorResponse")["properties"]["direction"]
    assert tuple(direction["enum"]) == contract.FACTOR_DIRECTIONS


@pytest.mark.parametrize(("method", "url"), REQUESTS)
@pytest.mark.parametrize("header", [None, "Basic abc", "Bearer"])
def test_requires_bearer_token(client, method, url, header):
    headers = {"Authorization": header} if header else {}
    # 본문이 틀려도 로그인 확인이 먼저다.
    response = client.request(method, url, headers=headers)

    assert response.status_code == 401
    assert response.json()["code"] == "unauthorized"
    assert response.headers["WWW-Authenticate"] == "Bearer"


def assert_stub(response):
    assert response.status_code == 503
    assert response.json()["code"] == "service_unavailable"


def assert_invalid(response):
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"


@pytest.mark.parametrize(
    "payload",
    [
        BODY,
        body(area_sqm=None),
        body(area_sqm=1),
        body(area_sqm=1000),
        body(address="가"),
        body(address="가" * 200),
        body(costs={"monthly_rent": 1}),
        body(costs={"monthly_rent": MAX_AMOUNT, "deposit": MAX_AMOUNT, "labor_cost": 0}),
        body(costs={"variable_cost_rate": 0}),
        body(costs={"variable_cost_rate": 0.95}),
        body(costs={"variable_cost_rate": 0.1234}),
        body(costs={"expected_monthly_sales": None}),
        {
            **{k: v for k, v in BODY.items() if k not in {"area_sqm", "costs"}},
            "costs": {k: COSTS[k] for k in REQUIRED_COSTS},
        },
    ],
)
def test_valid_create_reaches_the_service(client, signed_in, reached, payload):
    assert_stub(client.post(LIST, json=payload, headers=AUTH))
    assert reached == ["create_diagnosis"]


@pytest.mark.parametrize(
    "payload",
    [
        body(address=""),
        body(address="가" * 201),
        body(lat=90.1),
        body(lng=-180.1),
        body(area_sqm=0.9),
        body(area_sqm=1000.1),
        body(costs={"monthly_rent": 0}),
        body(costs={"variable_cost_rate": -0.0001}),
        body(costs={"variable_cost_rate": 0.9501}),
        body(costs={"variable_cost_rate": 0.12345}),
        body(costs={"deposit": None}),
        body(costs={"labor_cost": 1.5}),
        *[body(costs={name: -1}) for name in MONEY_FIELDS],
        *[body(costs={name: MAX_AMOUNT + 1}) for name in MONEY_FIELDS],
        *[{k: v for k, v in BODY.items() if k != name} for name in BODY if name != "area_sqm"],
        *[
            {**BODY, "costs": {k: v for k, v in COSTS.items() if k != name}}
            for name in sorted(REQUIRED_COSTS)
        ],
    ],
)
def test_invalid_create_is_rejected(client, signed_in, reached, payload):
    assert_invalid(client.post(LIST, json=payload, headers=AUTH))
    assert reached == []


@pytest.mark.parametrize("url", [LIST, f"{LIST}?limit=1", f"{LIST}?limit=100&cursor=abc", DETAIL])
def test_valid_reads_reach_the_service(client, signed_in, reached, url):
    assert_stub(client.get(url, headers=AUTH))
    assert len(reached) == 1


@pytest.mark.parametrize("url", [f"{LIST}?limit=0", f"{LIST}?limit=101", f"{LIST}/not-a-uuid"])
def test_invalid_read_is_rejected(client, signed_in, reached, url):
    assert_invalid(client.get(url, headers=AUTH))
    assert reached == []


def test_validation_error_does_not_echo_input(client, signed_in):
    payload = body(address="비밀 주소 " * 40, lat=97.123456, lng=126.987654)

    response = client.post(LIST, json=payload, headers={"Authorization": "Bearer secret-token"})

    assert_invalid(response)
    for secret in ("비밀 주소", "97.123456", "126.987654", "secret-token"):
        assert secret not in response.text


# A13 손익 다시 계산

EXIT = {"month": 12, "obligation_months": 3, "restoration_cost": 5_000_000}


def test_simulation_returns_simulation_response():
    response = operation(SIMULATIONS_PATH, "post")["responses"]["201"]
    schema = response["content"]["application/json"]["schema"]

    assert schema == {"$ref": "#/components/schemas/SimulationResponse"}


def test_simulation_request_schema():
    request = component("SimulationCreateRequest")
    overrides = component("CostOverrides")
    exit_schema = component("SimulationExit")

    assert set(request["properties"]) == {"overrides", "exit"}
    assert "required" not in request
    # 덮어쓸 수 있는 값은 A09 costs와 같고 모두 선택이다.
    assert set(overrides["properties"]) == set(COSTS)
    assert "required" not in overrides
    assert set(exit_schema["properties"]) == {
        "month",
        "obligation_months",
        "restoration_cost",
        "penalty_amount",
        "penalty_covers_remaining_rent",
    }
    assert set(exit_schema["required"]) == {"month", "obligation_months"}
    month = exit_schema["properties"]["month"]
    obligation = exit_schema["properties"]["obligation_months"]
    assert (month["minimum"], month["maximum"]) == (1, 120)
    assert (obligation["minimum"], obligation["maximum"]) == (0, 120)
    for schema in (request, overrides, exit_schema):
        assert schema["additionalProperties"] is False


@pytest.mark.parametrize(
    "payload",
    [
        {"overrides": {"monthly_rent": 2_200_000}},
        {"overrides": {"monthly_rent": 1, "rent_vat_included": True}},
        {"overrides": {"variable_cost_rate": 0.95, "expected_monthly_sales": 0}},
        {"exit": {"month": 1, "obligation_months": 0}},
        {"exit": {"month": 120, "obligation_months": 120}},
        {"overrides": {"monthly_rent": 2_200_000}, "exit": EXIT},
        {
            "exit": {
                **EXIT,
                "penalty_amount": 10_000_000,
                "penalty_covers_remaining_rent": None,
            }
        },
        {"overrides": None, "exit": EXIT},
        {"overrides": COSTS},
    ],
)
def test_valid_simulation_is_created(client, signed_in, simulate, payload):
    response = client.post(SIMULATIONS, json=payload, headers=AUTH)

    assert response.status_code == 201
    assert response.json() == SIMULATION_RESULT.model_dump(mode="json")
    # 로그인 사용자와 경로의 진단 ID, 검증된 본문이 서비스로 넘어간다.
    (user_id, diagnosis_id, body) = simulate.calls[0]
    assert (user_id, diagnosis_id) == (USER_ID, DIAGNOSIS_ID)
    assert body.model_dump(exclude_unset=True, mode="json") == payload


@pytest.mark.parametrize(("status", "code"), [(404, "not_found"), (503, "service_unavailable")])
def test_simulation_service_errors_reach_the_client(client, signed_in, simulate, status, code):
    simulate.error = AppError(status, code, "오류")

    response = client.post(SIMULATIONS, json={"exit": EXIT}, headers=AUTH)

    assert response.status_code == status
    assert response.json() == {"detail": "오류", "code": code}


def test_simulation_with_unknown_token_is_401_before_the_service(client, simulate, monkeypatch):
    async def fake_db():
        yield object()

    async def no_session(db, token, now):
        return None

    app.dependency_overrides[get_db] = fake_db
    monkeypatch.setattr(auth_service, "find_login", no_session)

    response = client.post(SIMULATIONS, json={"exit": EXIT}, headers=AUTH)

    assert response.status_code == 401
    assert response.json()["code"] == "unauthorized"
    assert response.headers["WWW-Authenticate"] == "Bearer"
    assert simulate.calls == []


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"overrides": {}},
        {"overrides": None, "exit": None},
        {"overrides": {"monthly_rent": 0}},
        {"overrides": {"monthly_rent": None}},
        # 예상 월매출을 지우는 null은 받지 않는다. 진단 값을 쓰려면 필드를 뺀다.
        {"overrides": {"expected_monthly_sales": None}},
        {"overrides": {"variable_cost_rate": 0.9501}},
        {"overrides": {"variable_cost_rate": 0.12345}},
        {"overrides": {"deposit": MAX_AMOUNT + 1}},
        {"overrides": {"rent": 2_200_000}},
        {"exit": {"month": 0, "obligation_months": 0}},
        {"exit": {"month": 121, "obligation_months": 0}},
        {"exit": {"month": 12, "obligation_months": -1}},
        {"exit": {"month": 12, "obligation_months": 121}},
        {"exit": {"month": 12}},
        {"exit": {"obligation_months": 3}},
        {"exit": {**EXIT, "restoration_cost": -1}},
        {"exit": {**EXIT, "unknown": 1}},
        {"exit": EXIT, "survival": True},
    ],
)
def test_invalid_simulation_is_rejected(client, signed_in, simulate, payload):
    assert_invalid(client.post(SIMULATIONS, json=payload, headers=AUTH))
    assert simulate.calls == []


def test_simulation_rejects_invalid_diagnosis_id(client, signed_in, simulate):
    assert_invalid(client.post(f"{LIST}/not-a-uuid/simulations", json={"exit": EXIT}, headers=AUTH))
    assert simulate.calls == []


def test_simulation_validation_error_does_not_echo_input(client, signed_in, simulate):
    payload = {"overrides": {"monthly_rent": 987_654_321_987}}

    response = client.post(
        SIMULATIONS, json=payload, headers={"Authorization": "Bearer secret-token"}
    )

    assert_invalid(response)
    for secret in ("987654321987", "secret-token"):
        assert secret not in response.text


# A12 진단 삭제


def test_delete_diagnosis_keeps_linked_contracts_in_spec():
    description = operation(DETAIL_PATH, "delete")["description"]

    # 11/27 변경: 진단을 지워도 연결된 계약은 남고 연결만 풀린다.
    assert "연결된 계약은 지우지 않고 연결만 푼다" in description


@pytest.mark.parametrize(
    ("finished", "status", "body"), [(True, 204, b""), (False, 202, b'{"status":"deleting"}')]
)
def test_delete_diagnosis_returns_204_or_202(
    client, signed_in, monkeypatch, finished, status, body
):
    calls = []

    async def fake_delete(db, user_id, diagnosis_id):
        calls.append((user_id, diagnosis_id))
        return finished

    monkeypatch.setattr(service, "delete_diagnosis", fake_delete)

    response = client.delete(DETAIL, headers=AUTH)

    assert (response.status_code, response.content) == (status, body)
    assert response.headers["Cache-Control"] == "no-store"
    assert calls == [(USER_ID, DIAGNOSIS_ID)]


@pytest.mark.parametrize(
    ("error", "status", "code"),
    [
        (AppError(404, "not_found", "진단을 찾을 수 없습니다"), 404, "not_found"),
        (AppError(503, "service_unavailable", "데이터베이스를 사용할 수 없습니다"), 503, None),
    ],
)
def test_delete_diagnosis_passes_service_errors(
    client, signed_in, monkeypatch, error, status, code
):
    async def fake_delete(db, user_id, diagnosis_id):
        raise error

    monkeypatch.setattr(service, "delete_diagnosis", fake_delete)

    response = client.delete(DETAIL, headers=AUTH)

    assert response.status_code == status
    assert response.json()["code"] == (code or "service_unavailable")


def test_delete_diagnosis_checks_login_before_deleting(client, monkeypatch):
    # 만료·로그아웃 토큰은 로그인 조회가 비어 401이고 삭제를 부르지 않는다.
    async def fail(*args):
        raise AssertionError("삭제를 부르면 안 된다")

    async def no_login(db, token, now):
        return None

    async def fake_db():
        yield object()

    monkeypatch.setattr(service, "delete_diagnosis", fail)
    monkeypatch.setattr(auth_service, "find_login", no_login)
    app.dependency_overrides[get_db] = fake_db
    try:
        response = client.delete(DETAIL, headers=AUTH)
    finally:
        app.dependency_overrides.clear()

    assert (response.status_code, response.json()["code"]) == (401, "unauthorized")


def test_delete_diagnosis_rejects_invalid_id(client, signed_in):
    assert_invalid(client.delete(f"{LIST}/not-a-uuid", headers=AUTH))


# A39 선택 삭제


@pytest.mark.parametrize(
    "ids",
    [
        [str(uuid.UUID(int=i + 1)) for i in range(1)],
        [str(uuid.UUID(int=i + 1)) for i in range(50)],
        [str(uuid.UUID(int=1))] * 3,
    ],
    ids=["one", "fifty", "duplicates"],
)
def test_valid_bulk_delete_reaches_the_service(client, signed_in, reached, ids):
    assert_stub(client.post(BULK_DELETE, json={"ids": ids}, headers=AUTH))
    assert reached == ["delete_diagnoses"]


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"ids": []},
        {"ids": [str(uuid.UUID(int=i + 1)) for i in range(51)]},
        {"ids": ["not-a-uuid"]},
        {"ids": None},
        {"ids": [str(uuid.UUID(int=i + 1)) for i in range(1)], "extra": 1},
    ],
    ids=["missing", "empty", "over-50", "not-uuid", "null", "extra-field"],
)
def test_invalid_bulk_delete_is_rejected(client, signed_in, reached, payload):
    assert_invalid(client.post(BULK_DELETE, json=payload, headers=AUTH))
    assert reached == []


def test_bulk_delete_response_fields_are_always_present():
    schema = component("BulkDeleteResponse")

    assert set(schema["properties"]) == {"deleted_ids", "deleting_ids", "not_found_ids"}
    assert set(schema["required"]) == set(schema["properties"])


def test_bulk_delete_requires_agreed_terms(client):
    async def fake_db():
        yield object()

    app.dependency_overrides[get_db] = fake_db
    app.dependency_overrides[get_login_user] = lambda: LoginUser(USER_ID, uuid.uuid4(), False)
    try:
        response = client.post(BULK_DELETE, json={"ids": [str(USER_ID)]}, headers=AUTH)
    finally:
        app.dependency_overrides.clear()

    assert (response.status_code, response.json()["code"]) == (403, "terms_not_agreed")
