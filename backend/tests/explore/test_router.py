"""상권 탐색 API 명세(A03–A05, A07, A38)와 라우트의 동작. 쿼리는 test_service_db.py에서 확인한다."""

import uuid
from datetime import date
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.auth import service as auth_service
from app.config import settings
from app.errors import AppError
from app.explore import service
from app.explore.schemas import (
    AREA_SUMMARY_EXAMPLES,
    AreaSummaryResponse,
    CategoryItem,
    CategoryListResponse,
    CountValue,
    NearestStation,
    NearestStationResponse,
    RegionResolveResponse,
    StoreItem,
    StoreListResponse,
)
from app.main import app

CATEGORIES = "/api/v1/categories"
RESOLVE = "/api/v1/regions/resolve"
STORES = "/api/v1/stores"
SUMMARY = "/api/v1/areas/summary"
HERE = "lat=37.5665&lng=126.978"


@pytest.fixture
def client(monkeypatch):
    # 로컬 backend/.env의 DB 주소와 상관없이 DB 없이 시작한다. 엔진은 시작할 때 만들어진다.
    monkeypatch.setattr(settings, "database_url", None)
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def operation(url: str) -> dict:
    return app.openapi()["paths"][url]["get"]


def component(name: str) -> dict:
    return app.openapi()["components"]["schemas"][name]


def parameters(url: str) -> dict:
    return {p["name"]: p for p in operation(url).get("parameters", [])}


def is_nullable(schema: dict) -> bool:
    return {"type": "null"} in schema.get("anyOf", [])


@pytest.mark.parametrize(
    ("url", "statuses"),
    [
        (CATEGORIES, {"200", "429", "503"}),
        (RESOLVE, {"200", "422", "429", "503"}),
        (STORES, {"200", "400", "404", "422", "429", "503"}),
    ],
)
def test_spec_lists_status_codes_without_login(url, statuses):
    assert set(operation(url)["responses"]) == statuses
    assert "security" not in operation(url)


@pytest.mark.parametrize(
    ("model", "fields", "nullable"),
    [
        ("CategoryItem", {"id", "name"}, set()),
        ("CategoryListResponse", {"items"}, set()),
        (
            "RegionResolveResponse",
            {"dong_code", "dong_name", "gu_name", "supported"},
            {"dong_code", "dong_name", "gu_name"},
        ),
        ("CategoryCount", {"category_id", "count"}, set()),
        (
            "StoreItem",
            {
                "id",
                "name",
                "category_id",
                "licensed_year",
                "lat",
                "lng",
                "distance_m",
                "status",
                "closed_on",
            },
            {"name", "licensed_year", "closed_on"},
        ),
        (
            "StoreListResponse",
            {
                "total",
                "returned",
                "truncated",
                "category_counts",
                "opened_1y",
                "closed_1y",
                "base_date",
                "items",
            },
            {"base_date"},
        ),
    ],
)
def test_response_fields_are_always_present(model, fields, nullable):
    schema = component(model)

    # 값이 없어도 필드를 빼지 않으므로 모두 required다.
    assert set(schema["properties"]) == fields
    assert set(schema["required"]) == fields
    assert {name for name, prop in schema["properties"].items() if is_nullable(prop)} == nullable


def test_location_parameters_are_required_with_ranges():
    for url in (RESOLVE, STORES):
        found = parameters(url)
        for name, limit in (("lat", 90), ("lng", 180)):
            assert found[name]["required"] is True
            assert found[name]["schema"]["minimum"] == -limit
            assert found[name]["schema"]["maximum"] == limit


def test_store_filter_parameters():
    found = parameters(STORES)
    radius = found["radius"]["schema"]
    radius = app.openapi()["components"]["schemas"][radius["$ref"].split("/")[-1]] | radius

    assert set(found) == {"lat", "lng", "radius", "category", "limit", "dong_code"}
    assert radius["enum"] == [150, 300, 500, 1000]
    assert radius["default"] == 500
    assert found["category"]["required"] is False
    assert {"type": "array", "items": {"type": "string"}} in found["category"]["schema"]["anyOf"]
    limit = found["limit"]["schema"]
    assert (limit["minimum"], limit["maximum"], limit["default"]) == (1, 1000, 1000)
    dong = found["dong_code"]
    assert dong["required"] is False
    assert {"type": "string", "pattern": r"^\d{8}$"} in dong["schema"]["anyOf"]


@pytest.mark.parametrize(
    "url",
    [
        CATEGORIES,
        f"{RESOLVE}?{HERE}",
        f"{RESOLVE}?lat=-90&lng=180",
        f"{STORES}?{HERE}",
        f"{STORES}?{HERE}&radius=500&limit=1",
        f"{STORES}?{HERE}&radius=150&category=cafe&category=korean&limit=1000",
    ],
)
def test_valid_requests_without_database_are_503(client, url):
    # A03·A04는 DB가 없으면, A05는 아직 구현 전이라 503이다.
    response = client.get(url)

    assert response.status_code == 503
    assert response.json()["code"] == "service_unavailable"


@pytest.mark.parametrize("base", [RESOLVE, STORES, SUMMARY])
@pytest.mark.parametrize(
    "query",
    [
        "lng=126.978",
        "lat=37.5665",
        "lat=90.1&lng=126.978",
        "lat=37.5665&lng=-180.1",
        "lat=nan&lng=126.978",
        "lat=37.5665&lng=inf",
        "lat=abc&lng=126.978",
    ],
)
def test_invalid_location_is_rejected(db_client, base, query):
    client = db_client
    suffix = "&category=cafe" if base == SUMMARY else ""
    response = client.get(f"{base}?{query}{suffix}")

    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"


@pytest.mark.parametrize("query", ["radius=200", "radius=abc", "limit=0", "limit=1001"])
def test_invalid_store_filter_is_rejected(db_client, query):
    response = db_client.get(f"{STORES}?{HERE}&{query}")

    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"


def test_validation_error_does_not_echo_coordinates(db_client):
    response = db_client.get(f"{STORES}?lat=97.123456&lng=126.987654")

    assert response.status_code == 422
    assert "97.123456" not in response.text
    assert "126.987654" not in response.text


# A07 상권 요약


def test_summary_spec_lists_status_codes():
    assert set(operation(SUMMARY)["responses"]) == {"200", "400", "401", "422", "429", "503"}


def test_summary_spec_marks_login_optional():
    # 토큰을 보내도 되고(HTTPBearer) 안 보내도 된다({}).
    assert operation(SUMMARY)["security"] == [{"HTTPBearer": []}, {}]


def test_summary_parameters():
    found = parameters(SUMMARY)
    radius = found["radius"]["schema"]
    radius = component(radius["$ref"].split("/")[-1]) | radius

    assert set(found) == {"lat", "lng", "radius", "category"}
    assert found["lat"]["required"] is True
    assert found["lng"]["required"] is True
    # 업종은 1개 이상 필수이고 A05처럼 여러 번 보낼 수 있다.
    assert found["category"]["required"] is True
    assert found["category"]["schema"] == {
        "type": "array",
        "items": {"type": "string"},
        "title": "Category",
        "description": "업종 ID. 1개 이상, 여러 번 보내면 합산한다",
    }
    assert radius["enum"] == [150, 300, 500, 1000]
    assert radius["default"] == 500


@pytest.mark.parametrize(
    ("model", "fields", "nullable"),
    [
        ("AreaRegion", {"dong_code", "dong_name", "gu_name"}, set()),
        ("CountValue", {"status", "count", "display"}, {"count"}),
        (
            "RadiusStats",
            {"radius_m", "same_category_count", "opened_1y", "closed_1y", "base_date"},
            {"base_date"},
        ),
        ("SourceRegion", {"code", "name"}, set()),
        (
            "DongStats",
            {
                "source_regions",
                "relation",
                "quarter",
                "population_quarter",
                "population_reference_only",
                "floating_population",
                "population_by_time",
                "population_by_age",
                "population_per_store",
                "avg_sales_per_store",
                "sales_unit_verified",
                "open_rate",
                "close_rate",
                "franchise_ratio",
            },
            {
                "population_quarter",
                "floating_population",
                "population_by_time",
                "population_by_age",
                "population_per_store",
                "avg_sales_per_store",
                "open_rate",
                "close_rate",
                "franchise_ratio",
            },
        ),
        (
            "AreaSummaryResponse",
            {"region", "radius_stats", "dong_stats", "missing", "locked"},
            {"dong_stats"},
        ),
    ],
)
def test_summary_fields_are_always_present(model, fields, nullable):
    test_response_fields_are_always_present(model, fields, nullable)


def test_summary_enums_match_spec():
    assert component("CountValue")["properties"]["status"]["enum"] == [
        "exact",
        "masked",
        "unavailable",
    ]
    assert component("DongStats")["properties"]["relation"]["enum"] == ["same", "split", "merged"]
    # 값이 하나뿐인 Literal은 enum 대신 const로 나온다.
    assert component("AreaSummaryResponse")["properties"]["locked"]["items"]["const"] == (
        "dong_stats"
    )


def test_summary_examples_cover_login_states():
    examples = operation(SUMMARY)["responses"]["200"]["content"]["application/json"]["examples"]
    assert set(examples) == {"logged_in", "logged_out"}

    logged_in = AreaSummaryResponse.model_validate(AREA_SUMMARY_EXAMPLES["logged_in"]["value"])
    logged_out = AreaSummaryResponse.model_validate(AREA_SUMMARY_EXAMPLES["logged_out"]["value"])

    assert logged_in.dong_stats is not None
    assert logged_in.locked == []
    # 로그인 전에는 행정동 지표를 내려주지 않고, 잠긴 값은 missing에 넣지 않는다.
    assert logged_out.dong_stats is None
    assert logged_out.locked == ["dong_stats"]
    assert logged_out.missing == []


LOGGED_OUT_SUMMARY = AreaSummaryResponse.model_validate(
    AREA_SUMMARY_EXAMPLES["logged_out"]["value"]
)


@pytest.fixture
def summary_calls(db_client, monkeypatch):
    calls = []

    async def fake(db, lat, lng, radius, category, *, logged_in):
        assert isinstance(db, FakeSession)
        calls.append((lat, lng, radius, category, logged_in))
        return LOGGED_OUT_SUMMARY

    monkeypatch.setattr(service, "get_area_summary", fake)
    return calls


@pytest.mark.parametrize("radius", [150, 300, 500, 1000])
def test_summary_passes_query_and_is_logged_out_without_token(db_client, summary_calls, radius):
    response = db_client.get(f"{SUMMARY}?{HERE}&category=cafe&radius={radius}")

    # 로그인 선택이므로 토큰이 없어도 401이 아니고, 로그인 전 응답이다.
    assert response.status_code == 200
    assert response.json() == LOGGED_OUT_SUMMARY.model_dump(mode="json")
    assert summary_calls == [(37.5665, 126.978, radius, ["cafe"], False)]
    assert response.headers["Cache-Control"] == "no-store"


def test_summary_passes_repeated_categories_in_order(db_client, summary_calls):
    response = db_client.get(f"{SUMMARY}?{HERE}&category=cafe&category=korean&category=cafe")

    assert response.status_code == 200
    # 중복 제거와 검증은 서비스가 한다. 라우트는 보낸 순서대로 넘긴다.
    assert summary_calls == [(37.5665, 126.978, 500, ["cafe", "korean", "cafe"], False)]


@pytest.mark.parametrize(
    ("login", "logged_in"),
    [
        ((uuid.uuid4(), uuid.uuid4(), True), True),
        # 약관에 동의하지 않은 사용자는 로그인하지 않은 것처럼 응답한다(200).
        ((uuid.uuid4(), uuid.uuid4(), False), False),
    ],
    ids=["consented", "not-agreed"],
)
def test_summary_login_state(db_client, summary_calls, monkeypatch, login, logged_in):
    async def find_login(db, token, now):
        return login

    monkeypatch.setattr(auth_service, "find_login", find_login)

    response = db_client.get(
        f"{SUMMARY}?{HERE}&category=cafe", headers={"Authorization": "Bearer example-token"}
    )

    assert response.status_code == 200
    assert summary_calls[0][4] is logged_in
    assert response.headers["Cache-Control"] == "no-store"


@pytest.mark.parametrize("header", ["Basic abc", "Bearer"])
def test_summary_malformed_authorization_is_401(db_client, summary_calls, header):
    response = db_client.get(f"{SUMMARY}?{HERE}&category=cafe", headers={"Authorization": header})

    assert (response.status_code, response.json()["code"]) == (401, "unauthorized")
    assert summary_calls == []


def test_summary_unusable_token_is_401(db_client, summary_calls, monkeypatch):
    # 없는 토큰, 만료·폐기된 세션, 탈퇴 요청한 사용자는 find_login이 None을 준다.
    async def find_login(db, token, now):
        return None

    monkeypatch.setattr(auth_service, "find_login", find_login)

    response = db_client.get(
        f"{SUMMARY}?{HERE}&category=cafe", headers={"Authorization": "Bearer expired-token"}
    )

    assert (response.status_code, response.json()["code"]) == (401, "unauthorized")
    assert response.headers["WWW-Authenticate"] == "Bearer"
    assert summary_calls == []


def test_summary_default_radius_is_500(db_client, summary_calls):
    db_client.get(f"{SUMMARY}?{HERE}&category=cafe")

    assert summary_calls[0][2] == 500


@pytest.mark.parametrize(
    "error",
    [
        AppError(400, "out_of_service_area", "서비스 지역(서울) 밖입니다"),
        AppError(422, "validation_error", "지원하지 않는 업종이 있습니다"),
    ],
)
def test_summary_errors_follow_spec(db_client, monkeypatch, error):
    async def fake(*args, **kwargs):
        raise error

    monkeypatch.setattr(service, "get_area_summary", fake)

    response = db_client.get(f"{SUMMARY}?{HERE}&category=cafe")

    assert response.status_code == error.status
    assert response.json() == {"detail": error.detail, "code": error.code}


def test_summary_without_database_is_503(client):
    response = client.get(f"{SUMMARY}?{HERE}&category=cafe")

    assert response.status_code == 503
    assert response.json()["code"] == "service_unavailable"


@pytest.mark.parametrize("authorization", ["Basic abc", "Bearer", "token-only"])
def test_summary_rejects_malformed_token(client, authorization):
    # 토큰 확인이 DB보다 먼저라 DB가 없어도 401이다.
    response = client.get(
        f"{SUMMARY}?{HERE}&category=cafe", headers={"Authorization": authorization}
    )

    assert response.status_code == 401
    assert response.json()["code"] == "unauthorized"


@pytest.mark.parametrize("query", ["", "&radius=200", "&radius=abc"])
def test_summary_rejects_invalid_filter(db_client, query):
    # category 누락, 허용하지 않는 반경
    category = "" if query == "" else "&category=cafe"
    response = db_client.get(f"{SUMMARY}?{HERE}{category}{query}")

    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"


def test_summary_validation_error_does_not_echo_coordinates(db_client):
    client = db_client
    response = client.get(f"{SUMMARY}?lat=97.123456&lng=126.987654&category=cafe")

    assert response.status_code == 422
    assert "97.123456" not in response.text
    assert "126.987654" not in response.text


# A03·A04: service를 바꿔 끼워 라우트가 인자와 응답을 제대로 넘기는지 본다.


class FakeSession:
    pass


@pytest.fixture
def db_client(client):
    from app.deps import get_db

    async def fake_db():
        yield FakeSession()

    app.dependency_overrides[get_db] = fake_db
    return client


def test_categories_returns_service_result(db_client, monkeypatch):
    async def fake(db):
        assert isinstance(db, FakeSession)
        return CategoryListResponse(items=[CategoryItem(id="cafe", name="카페")])

    monkeypatch.setattr(service, "list_categories", fake)

    response = db_client.get(CATEGORIES)

    assert response.status_code == 200
    assert response.json() == {"items": [{"id": "cafe", "name": "카페"}]}


@pytest.mark.parametrize(
    "result",
    [
        RegionResolveResponse(
            dong_code="11110515", dong_name="청운효자동", gu_name="종로구", supported=True
        ),
        RegionResolveResponse(dong_code=None, dong_name=None, gu_name=None, supported=False),
    ],
)
def test_resolve_passes_coordinates_and_returns_result(db_client, monkeypatch, result):
    calls = []

    async def fake(db, lat, lng):
        calls.append((lat, lng))
        return result

    monkeypatch.setattr(service, "resolve_region", fake)

    response = db_client.get(f"{RESOLVE}?lat=37.5665&lng=126.978")

    assert response.status_code == 200
    assert response.json() == result.model_dump()
    assert calls == [(37.5665, 126.978)]


def test_resolve_rejects_invalid_location_without_querying(db_client):
    # FakeSession에는 execute가 없어 쿼리를 보내면 500이 난다. 422면 쿼리 전에 막힌 것이다.
    response = db_client.get(f"{RESOLVE}?lat=91&lng=126.978")

    assert response.status_code == 422


# A05: service를 바꿔 끼워 쿼리 값이 그대로 넘어가고 오류가 명세대로 나오는지 본다.

EMPTY_STORES = StoreListResponse(
    total=0,
    returned=0,
    truncated=False,
    category_counts=[],
    opened_1y=CountValue(status="unavailable", count=None, display="자료 없음"),
    closed_1y=CountValue(status="unavailable", count=None, display="자료 없음"),
    base_date=None,
    items=[],
)


@pytest.mark.parametrize(
    ("query", "expected"),
    [
        (HERE, (37.5665, 126.978, 500, None, 1000, None)),
        (
            f"{HERE}&radius=150&category=cafe&category=korean&limit=10",
            (37.5665, 126.978, 150, ["cafe", "korean"], 10, None),
        ),
        (f"{HERE}&dong_code=11110515", (37.5665, 126.978, 500, None, 1000, "11110515")),
    ],
)
def test_stores_passes_query_to_service(db_client, monkeypatch, query, expected):
    calls = []

    async def fake(db, lat, lng, radius, categories, limit, dong_code):
        calls.append((lat, lng, radius, categories, limit, dong_code))
        return EMPTY_STORES

    monkeypatch.setattr(service, "list_stores", fake)

    response = db_client.get(f"{STORES}?{query}")

    assert response.status_code == 200
    assert response.json()["items"] == []
    assert calls == [expected]


@pytest.mark.parametrize(
    "error",
    [
        AppError(400, "out_of_service_area", "서비스 지역(서울) 밖입니다"),
        AppError(404, "not_found", "행정동을 찾을 수 없습니다"),
        AppError(422, "validation_error", "지원하지 않는 업종이 있습니다"),
    ],
)
def test_stores_errors_follow_spec(db_client, monkeypatch, error):
    async def fake(*args):
        raise error

    monkeypatch.setattr(service, "list_stores", fake)

    response = db_client.get(f"{STORES}?{HERE}")

    assert response.status_code == error.status
    assert response.json() == {"detail": error.detail, "code": error.code}


@pytest.mark.parametrize("dong_code", ["1111051", "111105150", "abcdefgh", ""])
def test_stores_rejects_malformed_dong_code_without_querying(db_client, dong_code):
    # FakeSession에는 execute가 없어 쿼리를 보내면 500이 난다. 422면 쿼리 전에 막힌 것이다.
    response = db_client.get(f"{STORES}?{HERE}&dong_code={dong_code}")

    assert response.status_code == 422


def test_stores_response_has_closed_fields(db_client, monkeypatch):
    item = StoreItem(
        id="general:X",
        name=None,
        category_id="cafe",
        licensed_year=None,
        lat=37.5,
        lng=126.9,
        distance_m=10,
        status="closed",
        closed_on=date(2026, 8, 20),
    )
    body = EMPTY_STORES.model_copy(
        update={
            "items": [item],
            "opened_1y": CountValue(status="masked", count=None, display="5건 미만"),
            "closed_1y": CountValue(status="exact", count=6, display="6"),
        }
    )

    async def fake(*args):
        return body

    monkeypatch.setattr(service, "list_stores", fake)

    data = db_client.get(f"{STORES}?{HERE}").json()

    assert data["opened_1y"] == {"status": "masked", "count": None, "display": "5건 미만"}
    assert data["closed_1y"] == {"status": "exact", "count": 6, "display": "6"}
    assert data["items"][0]["status"] == "closed"
    assert data["items"][0]["closed_on"] == "2026-08-20"


@pytest.mark.parametrize(
    ("name", "status", "expected"),
    [
        ("맛있는집", "closed", "맛O는집"),
        ("맛있는집", "open", "맛있는집"),
        ("카페 모카", "closed", "카O 모카"),
        ("가", "closed", "가"),
        ("가나", "closed", "가O"),
        ("", "closed", ""),
        (None, "closed", None),
        (None, "open", None),
    ],
)
def test_store_item_masks_closed_name(name, status, expected):
    row = SimpleNamespace(
        source="general",
        management_no="X",
        name=name,
        category_id="cafe",
        licensed_year=2019,
        lat=37.5,
        lng=126.9,
        distance_m=10,
        closed_on=date(2026, 8, 20),
    )

    assert service._store_item(row, status).name == expected


# A38 행정동 경계 (명세: SCRUM-302, 구현: SCRUM-303)

BOUNDARY_PATH = "/api/v1/regions/{dong_code}/boundary"
BOUNDARY = BOUNDARY_PATH.format(dong_code="11110515")
CACHE_CONTROL = "public, max-age=86400"

# API 명세서 A38 응답 예시. 좌표는 [경도, 위도]이고 수치는 예시다.
BOUNDARY_EXAMPLE = {
    "dong_code": "11110515",
    "dong_name": "청운효자동",
    "gu_name": "종로구",
    "boundary_version": "2026-10-01",
    "source": "통계청 SGIS 행정동 경계 (vuski/admdongkor ver20261001 가공, CC BY 4.0)",
    "boundary": {
        "type": "MultiPolygon",
        "coordinates": [
            [[[126.969, 37.584], [126.975, 37.584], [126.975, 37.589], [126.969, 37.584]]]
        ],
    },
}


def test_boundary_spec_lists_status_codes_without_login():
    assert set(operation(BOUNDARY_PATH)["responses"]) == {"200", "404", "422", "429", "503"}
    assert "security" not in operation(BOUNDARY_PATH)


def test_boundary_success_response_model():
    schema = operation(BOUNDARY_PATH)["responses"]["200"]["content"]["application/json"]["schema"]

    assert schema == {"$ref": "#/components/schemas/RegionBoundaryResponse"}


def test_boundary_path_parameter_is_eight_digits():
    found = parameters(BOUNDARY_PATH)

    assert set(found) == {"dong_code"}
    assert found["dong_code"]["in"] == "path"
    assert found["dong_code"]["required"] is True
    assert found["dong_code"]["schema"]["pattern"] == r"^\d{8}$"


def test_boundary_fields_are_always_present():
    response = component("RegionBoundaryResponse")
    fields = {"dong_code", "dong_name", "gu_name", "boundary_version", "source", "boundary"}

    assert set(response["properties"]) == fields
    assert set(response["required"]) == fields
    assert not any(is_nullable(prop) for prop in response["properties"].values())
    geometry = component("BoundaryGeometry")
    assert set(geometry["required"]) == {"type", "coordinates"}
    assert geometry["properties"]["type"]["const"] == "MultiPolygon"


def test_boundary_documents_the_cache_header():
    header = operation(BOUNDARY_PATH)["responses"]["200"]["headers"]["Cache-Control"]

    assert CACHE_CONTROL in header["description"]
    assert header["schema"]["example"] == CACHE_CONTROL
    # 하루 동안 이전 경계가 보일 수 있다는 점을 명세에 적는다.
    assert "하루" in operation(BOUNDARY_PATH)["description"]


def test_boundary_example_fits_the_response_model_and_is_shown_in_the_spec():
    from app.explore.schemas import RegionBoundaryResponse

    model = RegionBoundaryResponse.model_validate(BOUNDARY_EXAMPLE)

    assert model.model_dump(mode="json") == BOUNDARY_EXAMPLE
    assert component("RegionBoundaryResponse")["examples"] == [BOUNDARY_EXAMPLE]


def test_boundary_without_database_is_503(client):
    response = client.get(BOUNDARY)

    assert response.status_code == 503
    assert response.json()["code"] == "service_unavailable"


@pytest.mark.parametrize("dong_code", ["1111051", "111105150", "abcdefgh", "1111051a", "1111 515"])
def test_boundary_rejects_malformed_dong_code_without_querying(db_client, dong_code, monkeypatch):
    calls = []

    async def fake(db, code):
        calls.append(code)

    monkeypatch.setattr(service, "get_region_boundary", fake)

    response = db_client.get(BOUNDARY_PATH.format(dong_code=dong_code))

    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"
    assert calls == []
    assert dong_code not in response.text


def test_boundary_returns_service_result_with_cache_header(db_client, monkeypatch):
    from app.explore.schemas import RegionBoundaryResponse

    calls = []

    async def fake(db, dong_code):
        calls.append(dong_code)
        return RegionBoundaryResponse.model_validate(BOUNDARY_EXAMPLE)

    monkeypatch.setattr(service, "get_region_boundary", fake)

    response = db_client.get(BOUNDARY)

    assert response.status_code == 200
    assert response.json() == BOUNDARY_EXAMPLE
    assert response.headers["Cache-Control"] == CACHE_CONTROL
    assert calls == ["11110515"]


def test_boundary_not_found_follows_spec_and_is_not_cached(db_client, monkeypatch):
    async def fake(db, dong_code):
        raise AppError(404, "not_found", "행정동을 찾을 수 없습니다")

    monkeypatch.setattr(service, "get_region_boundary", fake)

    response = db_client.get(BOUNDARY)

    assert response.status_code == 404
    assert response.json() == {"detail": "행정동을 찾을 수 없습니다", "code": "not_found"}
    assert response.headers.get("Cache-Control") != CACHE_CONTROL


# --- A42 가까운 지하철역 (SCRUM-364) ---

NEAREST = "/api/v1/stations/nearest"
CITY_HALL = NearestStationResponse(
    station=NearestStation(name="시청", lines=["1호선", "2호선"], distance_m=230, walk_minutes=4)
)


def test_nearest_station_spec_is_public_and_nullable():
    op = operation(NEAREST)
    assert set(op["responses"]) == {"200", "400", "422", "429", "503"}
    assert "security" not in op
    assert set(parameters(NEAREST)) == {"lat", "lng"}
    assert is_nullable(component("NearestStationResponse")["properties"]["station"])
    assert set(component("NearestStation")["required"]) == {
        "name",
        "lines",
        "distance_m",
        "walk_minutes",
    }


@pytest.mark.parametrize("result", [CITY_HALL, NearestStationResponse(station=None)])
def test_nearest_station_returns_service_result(db_client, monkeypatch, result):
    calls = []

    async def fake(db, lat, lng):
        assert isinstance(db, FakeSession)
        calls.append((lat, lng))
        return result

    monkeypatch.setattr(service, "nearest_station", fake)

    response = db_client.get(f"{NEAREST}?{HERE}")

    assert response.status_code == 200
    assert response.json() == result.model_dump(mode="json")
    assert calls == [(37.5665, 126.978)]


@pytest.mark.parametrize(
    "query", ["", "lat=37.5665", "lat=91&lng=126.978", "lat=37.5665&lng=181", "lat=a&lng=b"]
)
def test_nearest_station_invalid_coordinates_are_422(db_client, query):
    response = db_client.get(f"{NEAREST}?{query}")

    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"


def test_nearest_station_outside_seoul_is_400(db_client, monkeypatch):
    async def fake(db, lat, lng):
        raise AppError(400, "out_of_service_area", "서비스 지역(서울) 밖입니다")

    monkeypatch.setattr(service, "nearest_station", fake)

    response = db_client.get(f"{NEAREST}?lat=37.40&lng=127.10")

    assert response.status_code == 400
    assert response.json() == {
        "detail": "서비스 지역(서울) 밖입니다",
        "code": "out_of_service_area",
    }


def test_nearest_station_without_database_is_503(client):
    response = client.get(f"{NEAREST}?{HERE}")

    assert response.status_code == 503
    assert response.json()["code"] == "service_unavailable"
