"""계약서 API 명세(A15–A19·A32·A33·A41)와 라우트의 입력·인증. A19는 빈 라우트다."""

import asyncio
import uuid

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.auth import service as auth_service
from app.contracts import service
from app.contracts.schemas import ContractAcceptedResponse
from app.deps import LoginUser, get_db, get_login_user
from app.errors import AppError
from app.main import app

ID = "00000000-0000-4000-8000-000000000004"
UPLOAD_PATH = "/api/v1/contracts"
DETAIL_PATH = "/api/v1/contracts/{contract_id}"
TERMS_PATH = "/api/v1/contracts/{contract_id}/terms"
APPLY_PATH = "/api/v1/contracts/{contract_id}/apply"
LINK_PATH = "/api/v1/contracts/{contract_id}/diagnosis"
MANUAL_PATH = "/api/v1/contracts/manual"
CLAUSES_PATH = "/api/v1/contracts/{contract_id}/clauses"
CLAUSE_PATH = "/api/v1/contracts/{contract_id}/clauses/{clause_id}"
UPLOAD = UPLOAD_PATH
DETAIL = DETAIL_PATH.format(contract_id=ID)
TERMS = TERMS_PATH.format(contract_id=ID)
APPLY = APPLY_PATH.format(contract_id=ID)
LINK = LINK_PATH.format(contract_id=ID)
AUTH = {"Authorization": "Bearer any"}
BULK_DELETE = f"{UPLOAD}/bulk-delete"
REQUESTS = [
    ("POST", UPLOAD),
    ("GET", DETAIL),
    ("PATCH", TERMS),
    ("POST", APPLY),
    ("DELETE", DETAIL),
    ("GET", UPLOAD),
    ("PATCH", LINK),
    ("POST", MANUAL_PATH),
    ("POST", BULK_DELETE),
    ("POST", CLAUSES_PATH.format(contract_id=ID)),
    ("DELETE", CLAUSE_PATH.format(contract_id=ID, clause_id=ID)),
]

TERM_KEYS = [
    "deposit",
    "monthly_rent",
    "management_fee",
    "rent_vat_included",
    "start_date",
    "end_date",
    "annual_increase_rate",
    "early_termination",
    "restoration",
]
EARLY_TERMINATION = {
    "allowed": True,
    "penalty_amount": 3_000_000,
    "notice_months": 3,
    "penalty_covers_remaining_rent": None,
}
RESTORATION = {"scope": "모든 시설", "estimated_cost": None}
TERM_VALUES = [
    2_700_000,
    False,
    "2026-12-01",
    0.05,
    EARLY_TERMINATION,
    RESTORATION,
    None,
]

# API 명세서 A17 요청 예시
PATCH_BODY = {
    "terms": [{"term_key": "monthly_rent", "confirmed_value": 2_700_000}],
    "complete": True,
}

# API 명세서 A16 응답 예시
DETAIL_EXAMPLE = {
    "id": ID,
    "diagnosis_id": "00000000-0000-4000-8000-000000000001",
    "status": "needs_review",
    "source": "upload",
    "step": None,
    "original_deleted": True,
    "terms": [
        {
            "term_key": "monthly_rent",
            "extracted_value": 2_700_000,
            "confirmed_value": None,
            "evidence_text": "월 차임 270만원",
            "page_no": 1,
            "confidence": 0.96,
        }
    ],
    "findings": [
        {
            "id": "00000000-0000-4000-8000-000000000005",
            "rule_id": "R02",
            "severity": "high",
            "evidence_text": "임차인은 모든 시설을 원상복구한다",
            "page_no": 2,
            "reason": "복구 범위가 넓고 불명확합니다",
            "check_points": ["복구 대상 시설의 목록"],
            "suggestion": None,
            "question": "이전 임차인이 설치한 시설도 복구 대상인가요?",
            "law": None,
            "confidence": 0.88,
        }
    ],
    "law_check": None,
    "judgments": None,
    "application": None,
    "error_code": None,
    "created_at": "2026-11-25T00:00:00Z",
    "expires_at": "2026-12-25T00:00:00Z",
    "notice": "법률 자문이 아닌 검토 보조입니다",
}

# API 명세서 A16 `law_check` 예시
LAW_CHECK_EXAMPLE = {
    "status": "ok",
    "items": [
        {
            "id": "00000000-0000-4000-8000-000000000007",
            "page_no": 2,
            "evidence_text": "임대인은 언제든지 점포에 들어올 수 있다",
            "reason": "검색한 법령과 함께 계약 전에 확인해 볼 조항입니다.",
            "check_points": ["이 조항이 실제로 뜻하는 범위와 조건"],
            "question": "이 조항은 어떤 경우에 적용되나요?",
            "laws": [
                {
                    "law_name": "예시 임대차법",
                    "article_no": "19의2",
                    "title": "예시 제목",
                    "effective_on": "2025-01-01",
                    "source_url": "https://law.example.test/19",
                }
            ],
        }
    ],
}

# API 명세서 A18 응답 예시. A16의 application이 같은 형식이다.
APPLICATION_EXAMPLE = {
    "before": {
        "monthly_rent": 2_500_000,
        "break_even_sales": 11_666_667,
        "monthly_profit": 800_000,
        "estimated_loss": 21_800_000,
    },
    "after": {
        "monthly_rent": 2_700_000,
        "break_even_sales": 12_000_000,
        "monthly_profit": 600_000,
        "estimated_loss": 23_000_000,
    },
    "term_changes": [
        {"term_key": "deposit", "before": 30_000_000, "after": 35_000_000, "affects_profit": False},
        {
            "term_key": "monthly_rent",
            "before": 2_500_000,
            "after": 2_700_000,
            "affects_profit": True,
        },
    ],
    "assumptions": ["권리금과 시설비를 회수하지 못함", "보증금은 전액 반환"],
    "simulation_id": "00000000-0000-4000-8000-000000000006",
    "exit": {
        "month": 12,
        "obligation_months": 6,
        "restoration_cost": 5_000_000,
        "penalty_amount": None,
        "penalty_covers_remaining_rent": None,
    },
    "created_at": "2026-11-25T00:00:00Z",
}

# API 명세서 A32 응답 예시
LIST_EXAMPLE = {
    "items": [
        {
            "id": ID,
            "status": "needs_review",
            "source": "upload",
            "diagnosis": {
                "id": "00000000-0000-4000-8000-000000000001",
                "address": "예시 주소",
                "category_id": "cafe",
            },
            "created_at": "2026-11-25T00:00:00Z",
            "expires_at": "2026-12-25T00:00:00Z",
        }
    ],
    "next_cursor": None,
    "total": 1,
}

# API 명세서 A33 요청 예시
LINK_BODY = {
    "diagnosis_id": "00000000-0000-4000-8000-000000000001",
    "same_place_confirmed": True,
}


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


def operation(path: str, method: str) -> dict:
    return app.openapi()["paths"][path][method]


def component(name: str) -> dict:
    return app.openapi()["components"]["schemas"][name]


def resolve(schema: dict) -> dict:
    ref = schema.get("$ref")
    return component(ref.rsplit("/", 1)[-1]) if ref else schema


def is_nullable(schema: dict) -> bool:
    return {"type": "null"} in schema.get("anyOf", [])


def enum_of(schema: dict) -> list:
    options = schema.get("anyOf", [schema])
    for option in options:
        option = resolve(option)
        if "enum" in option:
            return option["enum"]
        if "const" in option:
            return [option["const"]]
    raise AssertionError(f"enum 없음: {schema}")


def contract_model(name: str):
    from app.contracts import schemas

    return getattr(schemas, name)


@pytest.mark.parametrize(
    ("path", "method", "statuses"),
    [
        (
            UPLOAD_PATH,
            "post",
            {"202", "401", "403", "404", "409", "413", "415", "422", "429", "503"},
        ),
        (DETAIL_PATH, "get", {"200", "401", "403", "404", "422", "429", "503"}),
        (TERMS_PATH, "patch", {"200", "401", "403", "404", "409", "422", "429", "503"}),
        (APPLY_PATH, "post", {"201", "401", "403", "404", "409", "422", "429", "503"}),
        (DETAIL_PATH, "delete", {"202", "204", "401", "403", "404", "422", "429", "503"}),
        (UPLOAD_PATH, "get", {"200", "401", "403", "422", "429", "503"}),
        (LINK_PATH, "patch", {"200", "401", "403", "404", "409", "422", "429", "503"}),
        (MANUAL_PATH, "post", {"201", "401", "403", "404", "422", "429", "503"}),
        (CLAUSES_PATH, "post", {"201", "401", "403", "404", "409", "422", "429", "503"}),
        (CLAUSE_PATH, "delete", {"200", "401", "403", "404", "409", "422", "429", "503"}),
    ],
)
def test_spec_lists_status_codes_and_bearer_auth(path, method, statuses):
    assert set(operation(path, method)["responses"]) == statuses
    assert operation(path, method)["security"] == [{"HTTPBearer": []}]


@pytest.mark.parametrize(
    ("path", "method", "status", "model"),
    [
        (UPLOAD_PATH, "post", "202", "ContractAcceptedResponse"),
        (DETAIL_PATH, "get", "200", "ContractDetailResponse"),
        (TERMS_PATH, "patch", "200", "ContractDetailResponse"),
        # A16의 application과 같은 형식이다.
        (APPLY_PATH, "post", "201", "ContractApplication"),
        (UPLOAD_PATH, "get", "200", "ContractListResponse"),
        # A16 응답과 같은 형식이다.
        (LINK_PATH, "patch", "200", "ContractDetailResponse"),
        (MANUAL_PATH, "post", "201", "ContractDetailResponse"),
    ],
)
def test_success_response_models(path, method, status, model):
    schema = operation(path, method)["responses"][status]["content"]["application/json"]["schema"]

    assert schema == {"$ref": f"#/components/schemas/{model}"}


@pytest.mark.parametrize(
    ("path", "method", "codes"),
    [
        (
            UPLOAD_PATH,
            "post",
            [
                "contract_processing",
                "file_too_large",
                "unsupported_file",
                "too_many_pages",
                "encrypted_file",
                "consent_required",
            ],
        ),
        (
            TERMS_PATH,
            "patch",
            ["contract_processing", "contract_failed", "invalid_term", "terms_incomplete"],
        ),
        (
            APPLY_PATH,
            "post",
            ["contract_not_confirmed", "contract_failed", "contract_not_linked"],
        ),
        (
            LINK_PATH,
            "patch",
            ["same_place_unconfirmed", "contract_processing", "contract_failed"],
        ),
        (MANUAL_PATH, "post", ["invalid_term", "terms_incomplete"]),
    ],
)
def test_description_lists_error_codes(path, method, codes):
    description = operation(path, method)["description"]

    assert [code for code in codes if f"`{code}`" not in description] == []


def test_upload_does_not_require_a_diagnosis():
    paths = app.openapi()["paths"]

    assert "/api/v1/diagnoses/{diagnosis_id}/contracts" not in paths
    assert "parameters" not in operation(UPLOAD_PATH, "post")


def test_upload_description_states_processing_limit_and_diagnosis_404():
    description = operation(UPLOAD_PATH, "post")["description"]

    assert "사용자당 처리 중인 계약은 1개" in description
    assert "`diagnosis_id`" in description
    assert "404" in description


def test_upload_is_documented_as_multipart():
    request_body = operation(UPLOAD_PATH, "post")["requestBody"]
    schema = request_body["content"]["multipart/form-data"]["schema"]

    assert request_body["required"] is True
    assert set(request_body["content"]) == {"multipart/form-data"}
    assert set(schema["required"]) == {"files", "consent_version", "consented"}
    assert set(schema["properties"]) == {*schema["required"], "diagnosis_id"}
    diagnosis_id = schema["properties"]["diagnosis_id"]
    assert (diagnosis_id["type"], diagnosis_id["format"]) == ("string", "uuid")
    files = schema["properties"]["files"]
    assert (files["type"], files["minItems"]) == ("array", 1)
    assert files["items"] == {"type": "string", "format": "binary"}
    assert schema["properties"]["consent_version"]["type"] == "string"
    assert schema["properties"]["consented"]["type"] == "boolean"


@pytest.mark.parametrize(
    ("model", "fields", "nullable"),
    [
        ("ContractAcceptedResponse", {"id", "status", "step"}, set()),
        (
            "ContractDetailResponse",
            {
                "id",
                "diagnosis_id",
                "status",
                "source",
                "step",
                "original_deleted",
                "terms",
                "findings",
                "law_check",
                "judgments",
                "application",
                "error_code",
                "created_at",
                "expires_at",
                "notice",
            },
            {"diagnosis_id", "step", "law_check", "judgments", "application", "error_code"},
        ),
        (
            "ContractTerm",
            {
                "term_key",
                "extracted_value",
                "confirmed_value",
                "evidence_text",
                "page_no",
                "confidence",
            },
            {"extracted_value", "confirmed_value", "evidence_text", "page_no", "confidence"},
        ),
        (
            "ContractFinding",
            {
                "id",
                "rule_id",
                "severity",
                "evidence_text",
                "page_no",
                "reason",
                "check_points",
                "suggestion",
                "question",
                "law",
                "confidence",
            },
            {"page_no", "suggestion", "law"},
        ),
        (
            "ContractLaw",
            {"law_name", "article_no", "source_url", "effective_on", "checked_at"},
            set(),
        ),
        (
            "ContractApplication",
            {
                "before",
                "after",
                "term_changes",
                "assumptions",
                "simulation_id",
                "exit",
                "created_at",
            },
            set(),
        ),
        (
            "ContractProfitSnapshot",
            {"monthly_rent", "break_even_sales", "monthly_profit", "estimated_loss"},
            {"monthly_profit", "estimated_loss"},
        ),
        ("ContractTermChange", {"term_key", "before", "after", "affects_profit"}, {"before"}),
        (
            "ContractExit",
            {
                "month",
                "obligation_months",
                "restoration_cost",
                "penalty_amount",
                "penalty_covers_remaining_rent",
            },
            {"restoration_cost", "penalty_amount", "penalty_covers_remaining_rent"},
        ),
        ("EarlyTerminationValue", set(EARLY_TERMINATION), set(EARLY_TERMINATION)),
        ("RestorationValue", set(RESTORATION), set(RESTORATION)),
        ("ContractTermUpdate", {"term_key", "confirmed_value"}, {"confirmed_value"}),
        ("ContractTermsUpdateRequest", {"terms", "complete"}, set()),
        ("ContractListResponse", {"items", "next_cursor", "total"}, {"next_cursor"}),
        (
            "ContractListItem",
            {"id", "status", "source", "diagnosis", "created_at", "expires_at"},
            {"diagnosis"},
        ),
        ("ContractListDiagnosis", {"id", "address", "category_id"}, set()),
    ],
)
def test_schema_fields_are_always_present(model, fields, nullable):
    schema = component(model)

    # 값이 없어도 필드를 빼지 않으므로 모두 required다.
    assert set(schema["properties"]) == fields
    assert set(schema["required"]) == fields
    assert {name for name, prop in schema["properties"].items() if is_nullable(prop)} == nullable


@pytest.mark.parametrize(
    ("model", "field", "values"),
    [
        ("ContractAcceptedResponse", "status", ["processing"]),
        ("ContractAcceptedResponse", "step", ["ocr", "masking", "analysis", "deletion"]),
        # canceling은 404라 응답에 없다.
        ("ContractDetailResponse", "status", ["processing", "needs_review", "confirmed", "failed"]),
        ("ContractDetailResponse", "step", ["ocr", "masking", "analysis", "deletion"]),
        (
            "ContractDetailResponse",
            "error_code",
            [
                "unreadable",
                "not_contract",
                "masking_failed",
                "analysis_failed",
                "service_unavailable",
                "timeout",
            ],
        ),
        ("ContractTerm", "term_key", TERM_KEYS),
        ("ContractTermUpdate", "term_key", TERM_KEYS),
        ("ContractTermChange", "term_key", TERM_KEYS),
        ("ContractFinding", "rule_id", [f"R0{n}" for n in range(1, 9)]),
        ("ContractFinding", "severity", ["high", "medium", "low"]),
        # A32도 canceling 계약은 뺀다.
        ("ContractListItem", "status", ["processing", "needs_review", "confirmed", "failed"]),
        ("ContractDetailResponse", "source", ["upload", "manual"]),
        ("ContractListItem", "source", ["upload", "manual"]),
    ],
)
def test_enums(model, field, values):
    assert enum_of(component(model)["properties"][field]) == values


@pytest.mark.parametrize(
    ("model", "field"),
    [
        ("ContractTerm", "extracted_value"),
        ("ContractTerm", "confirmed_value"),
        ("ContractTermUpdate", "confirmed_value"),
    ],
)
def test_term_value_types_are_documented(model, field):
    options = component(model)["properties"][field]["anyOf"]

    assert {o["$ref"].rsplit("/", 1)[-1] for o in options if "$ref" in o} == {
        "EarlyTerminationValue",
        "RestorationValue",
    }
    assert {o["type"] for o in options if "type" in o} == {
        "boolean",
        "integer",
        "number",
        "string",
        "null",
    }


@pytest.mark.parametrize("value", TERM_VALUES)
def test_response_keeps_term_value_type(value):
    term = {**DETAIL_EXAMPLE["terms"][0], "extracted_value": value, "confirmed_value": value}

    dumped = contract_model("ContractTerm").model_validate(term).model_dump(mode="json")

    assert dumped == term
    assert type(dumped["confirmed_value"]) is type(value)


@pytest.mark.parametrize("diagnosis_id", [DETAIL_EXAMPLE["diagnosis_id"], None])
@pytest.mark.parametrize("application", [None, APPLICATION_EXAMPLE])
def test_spec_example_fits_detail_response(application, diagnosis_id):
    example = {**DETAIL_EXAMPLE, "application": application, "diagnosis_id": diagnosis_id}

    model = contract_model("ContractDetailResponse").model_validate(example)

    assert model.model_dump(mode="json") == example


@pytest.mark.parametrize("law_check", [LAW_CHECK_EXAMPLE, {"status": "failed", "items": []}, None])
def test_law_check_example_fits_detail_response(law_check):
    example = {**DETAIL_EXAMPLE, "law_check": law_check}

    model = contract_model("ContractDetailResponse").model_validate(example)

    assert model.model_dump(mode="json") == example


# API 명세서 A16 `judgments` 예시 (SCRUM-268)
JUDGMENT_LAW = {
    "law_name": "예시 임대차법",
    "article_no": "10의4",
    "title": "예시 제목",
    "effective_on": "2026-05-12",
    "source_url": "https://law.example.test/10-4",
    "plain": "임대인은 정당한 사유 없이 새 임차인과의 계약을 거절할 수 없어요",
}
JUDGMENTS_EXAMPLE = {
    "status": "ok",
    "items": [
        {
            "id": "00000000-0000-4000-8000-000000000008",
            "page_no": 2,
            "evidence_text": "임차인은 권리금을 주장하지 않는다",
            "verdict": "caution",
            "phrase": "권리금을 주장하지 않는다",
            "rule_id": "R05",
            "severity": "high",
            "reason": "나갈 때 권리금을 회수하기 어려울 수 있습니다.",
            "check_points": ["권리금 포기·주선 금지 문구가 있는지"],
            "question": "계약이 끝날 때 신규 임차인을 주선해 권리금을 받을 수 있나요?",
            "laws": [JUDGMENT_LAW],
            "source": "ocr",
        },
        {
            "id": "00000000-0000-4000-8000-000000000009",
            "page_no": 2,
            "evidence_text": "갑은 신규 임차인과의 계약을 정당한 사유 없이 거절하지 않는다",
            "verdict": "ok",
            "phrase": None,
            "rule_id": None,
            "severity": None,
            "reason": "",
            "check_points": [],
            "question": "",
            "laws": [],
            "source": "ocr",
        },
    ],
}


@pytest.mark.parametrize(
    "judgments",
    [JUDGMENTS_EXAMPLE, {"status": "failed", "items": []}, {"status": "ok", "items": []}, None],
    ids=["example", "failed", "no-items", "not-run"],
)
def test_judgments_example_fits_detail_response(judgments):
    example = {**DETAIL_EXAMPLE, "judgments": judgments}

    model = contract_model("ContractDetailResponse").model_validate(example)

    assert model.model_dump(mode="json") == example


def test_judgment_with_too_many_laws_or_unknown_verdict_is_rejected():
    item = JUDGMENTS_EXAMPLE["items"][0]
    for bad in ({**item, "laws": [JUDGMENT_LAW] * 4}, {**item, "verdict": "danger"}):
        example = {**DETAIL_EXAMPLE, "judgments": {"status": "ok", "items": [bad]}}
        with pytest.raises(ValidationError):
            contract_model("ContractDetailResponse").model_validate(example)


def test_additional_check_without_law_is_rejected():
    item = {**LAW_CHECK_EXAMPLE["items"][0], "laws": []}

    with pytest.raises(ValidationError):
        contract_model("ContractAdditionalCheck").model_validate(item)


def test_spec_example_fits_accepted_response():
    example = {"id": ID, "status": "processing", "step": "ocr"}

    model = contract_model("ContractAcceptedResponse").model_validate(example)

    assert model.model_dump(mode="json") == example


@pytest.mark.parametrize(("method", "url"), REQUESTS)
@pytest.mark.parametrize("header", [None, "Basic abc", "Bearer"])
def test_requires_bearer_token(client, method, url, header):
    headers = {"Authorization": header} if header else {}

    response = client.request(method, url, headers=headers)

    assert response.status_code == 401
    assert response.json()["code"] == "unauthorized"
    assert response.headers["WWW-Authenticate"] == "Bearer"


@pytest.fixture
def signed_in():
    async def fake_db():
        yield object()

    app.dependency_overrides[get_db] = fake_db
    app.dependency_overrides[get_login_user] = lambda: LoginUser(uuid.uuid4(), uuid.uuid4(), True)
    yield
    app.dependency_overrides.clear()


@pytest.fixture
def reached(monkeypatch):
    """A16–A18·A32·A33 서비스를 가짜로 바꿔, 입력 검증을 지난 요청만 도달하는지 확인한다."""
    calls: list[str] = []

    def stub(name):
        async def fake(*args):
            calls.append(name)
            raise AppError(503, "service_unavailable", "가짜 서비스")

        return fake

    names = (
        "get_contract",
        "update_terms",
        "apply_contract",
        "list_contracts",
        "link_diagnosis",
        "create_manual_contract",
        "delete_contracts",
    )
    for name in names:
        monkeypatch.setattr(service, name, stub(name))
    return calls


def assert_stub(response):
    assert response.status_code == 503
    assert response.json()["code"] == "service_unavailable"


def assert_invalid(response):
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"


PDF_BYTES = b"%PDF-1.7 example"
CONSENT = {"consent_version": "contract-draft-2026-12-06", "consented": "true"}


@pytest.fixture
def uploads(monkeypatch):
    """A15 서비스를 가짜로 바꿔 라우트가 넘긴 값을 모은다."""
    calls = []

    async def fake(
        db, store, analyzer, user_id, files, *, consent_version, consented, diagnosis_id
    ):
        calls.append(
            {
                "files": files,
                "consent_version": consent_version,
                "consented": consented,
                "diagnosis_id": diagnosis_id,
            }
        )
        return ContractAcceptedResponse(id=ID, status="processing", step="ocr")

    monkeypatch.setattr(service, "create_contract", fake)
    return calls


def upload(client, files=None, data=None, headers=AUTH):
    if files is None:
        files = [("files", ("계약서-홍길동.pdf", PDF_BYTES, "application/pdf"))]
    return client.post(UPLOAD, files=files, data=CONSENT if data is None else data, headers=headers)


@pytest.mark.parametrize(
    ("extra", "diagnosis_id"), [({}, None), ({"diagnosis_id": ID}, uuid.UUID(ID))]
)
def test_upload_passes_files_in_order(client, signed_in, uploads, extra, diagnosis_id):
    files = [
        ("files", ("1.png", b"\x89PNG first", "image/png")),
        ("files", ("2.pdf", PDF_BYTES, "application/pdf")),
    ]

    response = upload(client, files, {**CONSENT, **extra})

    assert response.status_code == 202
    assert response.json() == {"id": ID, "status": "processing", "step": "ocr"}
    assert uploads == [
        {
            "files": [b"\x89PNG first", PDF_BYTES],
            "consent_version": "contract-draft-2026-12-06",
            "consented": True,
            "diagnosis_id": diagnosis_id,
        }
    ]


def test_unchecked_consent_reaches_service_as_false(client, signed_in, uploads):
    # 동의 여부와 버전은 service가 검사해 422 consent_required를 준다.
    upload(client, data={**CONSENT, "consented": "false"})

    assert uploads[0]["consented"] is False


@pytest.mark.parametrize(
    ("files", "data"),
    [
        ([], CONSENT),
        (None, {"consented": "true"}),
        (None, {"consent_version": "contract-draft-2026-12-06"}),
        (None, {**CONSENT, "consented": "maybe"}),
        (None, {**CONSENT, "diagnosis_id": "not-a-uuid"}),
    ],
)
def test_invalid_upload_form_is_rejected(client, signed_in, uploads, files, data):
    response = client.post(
        UPLOAD,
        files=files if files is not None else [("files", ("a.pdf", PDF_BYTES, "application/pdf"))],
        data=data,
        headers=AUTH,
    )

    assert_invalid(response)
    assert uploads == []


def test_files_sent_as_text_are_rejected(client, signed_in, uploads):
    assert_invalid(client.post(UPLOAD, data={**CONSENT, "files": "text"}, headers=AUTH))
    assert uploads == []


def test_malformed_multipart_keeps_the_existing_400_error(client, signed_in, uploads):
    response = client.post(
        UPLOAD,
        content=b"",
        headers={**AUTH, "Content-Type": "multipart/form-data"},
    )

    assert response.status_code == 400
    assert response.json()["code"] == "bad_request"
    assert uploads == []


def test_more_than_ten_files_is_too_many_pages(client, signed_in, uploads):
    files = [("files", (f"{n}.png", b"\x89PNG", "image/png")) for n in range(11)]

    response = upload(client, files)

    assert response.status_code == 422
    assert response.json()["code"] == "too_many_pages"
    assert uploads == []


def test_content_length_over_limit_is_rejected_before_parsing(monkeypatch):
    import app.contracts.router as contract_router

    monkeypatch.setattr(contract_router, "MAX_TOTAL_FILE_BYTES", 64)
    from starlette.datastructures import Headers

    class RequestStub:
        headers = Headers({"content-length": str(64 + 64 * 1024 + 1)})

        def stream(self):
            raise AssertionError("content-length must reject before reading the body")

    async def parse_form():
        async with contract_router._limited_form(RequestStub()):
            pass

    with pytest.raises(AppError) as raised:
        asyncio.run(parse_form())

    assert (raised.value.status, raised.value.code) == (413, "file_too_large")
    assert raised.value.detail == "파일당 10MB, 합계 20MB까지 올릴 수 있습니다"


def test_upload_parser_stops_reading_when_file_exceeds_limit(monkeypatch):
    from starlette.datastructures import Headers

    import app.contracts.router as contract_router

    monkeypatch.setattr(contract_router, "MAX_FILE_BYTES", 1024)
    monkeypatch.setattr(contract_router, "MAX_TOTAL_FILE_BYTES", 2048)

    boundary = b"boundary"
    prefix = (
        b'--boundary\r\nContent-Disposition: form-data; name="files"; filename="x.pdf"\r\n'
        b"Content-Type: application/pdf\r\n\r\n"
    )
    payload = prefix + b"%PDF-" + b"0" * 3000 + b"\r\n--boundary--\r\n"
    chunks = [payload[index : index + 256] for index in range(0, len(payload), 256)]
    consumed = 0

    async def stream():
        nonlocal consumed
        for chunk in chunks:
            consumed += 1
            yield chunk

    class RequestStub:
        headers = Headers({"content-type": "multipart/form-data; boundary=boundary"})

        def stream(self):
            return stream()

    async def parse_form():
        async with contract_router._limited_form(RequestStub()):
            pass

    with pytest.raises(AppError) as raised:
        asyncio.run(parse_form())

    assert (raised.value.status, raised.value.code) == (413, "file_too_large")
    assert raised.value.detail == "파일당 10MB, 합계 20MB까지 올릴 수 있습니다"
    assert consumed < len(chunks)


def test_upload_size_limit_uses_the_a15_error_response(client, signed_in, uploads, monkeypatch):
    import app.contracts.router as contract_router

    monkeypatch.setattr(contract_router, "MAX_FILE_BYTES", 2048)
    monkeypatch.setattr(contract_router, "MAX_TOTAL_FILE_BYTES", 2048)

    response = upload(
        client,
        [
            ("files", ("first.pdf", PDF_BYTES + b"x" * 1100, "application/pdf")),
            ("files", ("second.pdf", PDF_BYTES + b"x" * 1100, "application/pdf")),
        ],
    )

    assert response.status_code == 413
    assert response.json() == {
        "detail": "파일당 10MB, 합계 20MB까지 올릴 수 있습니다",
        "code": "file_too_large",
    }
    assert uploads == []


def test_upload_errors_do_not_echo_file_name_or_content(client, signed_in, uploads, caplog):
    secret = {"consent_version": "x" * 101, "consented": "true"}

    response = upload(client, data=secret)

    assert_invalid(response)
    for text in ("계약서-홍길동", "example", "x" * 101):
        assert text not in response.text
        assert text not in caplog.text


LAW_CHECK_ITEM = LAW_CHECK_EXAMPLE["items"][0]


@pytest.mark.parametrize(
    "law_check",
    [
        # 근거 조문이 있는 추가 확인 항목
        LAW_CHECK_EXAMPLE,
        # 근거 조문이 여러 개
        {
            "status": "ok",
            "items": [{**LAW_CHECK_ITEM, "laws": LAW_CHECK_ITEM["laws"] * 2}],
        },
        # 근거를 찾은 항목 없음, 검색 실패, 실행하지 않음
        {"status": "ok", "items": []},
        {"status": "failed", "items": []},
        None,
    ],
    ids=["one-law", "many-laws", "no-items", "search-failed", "not-run"],
)
def test_read_returns_law_check(client, signed_in, monkeypatch, law_check):
    example = {**DETAIL_EXAMPLE, "law_check": law_check}

    async def fake(*args):
        return contract_model("ContractDetailResponse").model_validate(example)

    monkeypatch.setattr(service, "get_contract", fake)

    response = client.get(DETAIL, headers=AUTH)

    assert response.status_code == 200
    assert response.json() == example


def test_read_reaches_the_service(client, signed_in, reached):
    assert_stub(client.get(DETAIL, headers=AUTH))
    assert reached == ["get_contract"]


@pytest.mark.parametrize(
    "payload",
    [
        PATCH_BODY,
        {"terms": [], "complete": False},
        {
            "terms": [{"term_key": key, "confirmed_value": None} for key in TERM_KEYS],
            "complete": False,
        },
        *[
            {"terms": [{"term_key": "deposit", "confirmed_value": value}], "complete": False}
            for value in TERM_VALUES
        ],
        # 조건 키에 맞지 않는 값은 service가 422 invalid_term으로 막는다(SCRUM-143).
        {"terms": [{"term_key": "monthly_rent", "confirmed_value": "abc"}], "complete": False},
    ],
)
def test_valid_update_reaches_the_service(client, signed_in, reached, payload):
    assert_stub(client.patch(TERMS, json=payload, headers=AUTH))
    assert reached == ["update_terms"]


@pytest.mark.parametrize(
    "payload",
    [
        {"complete": True},
        {"terms": []},
        {"terms": None, "complete": True},
        {"terms": [{"term_key": "monthly_rent"}], "complete": True},
        {"terms": [{"confirmed_value": 1}], "complete": True},
        {"terms": [{"term_key": "unknown", "confirmed_value": 1}], "complete": True},
        {"terms": PATCH_BODY["terms"] * 2, "complete": True},
    ],
)
def test_invalid_update_is_rejected(client, signed_in, reached, payload):
    assert_invalid(client.patch(TERMS, json=payload, headers=AUTH))
    assert reached == []


@pytest.mark.parametrize(
    ("method", "url"),
    [
        ("GET", DETAIL_PATH.format(contract_id="not-a-uuid")),
        ("PATCH", TERMS_PATH.format(contract_id="not-a-uuid")),
        ("POST", APPLY_PATH.format(contract_id="not-a-uuid")),
        ("DELETE", DETAIL_PATH.format(contract_id="not-a-uuid")),
    ],
)
def test_invalid_id_is_rejected(client, signed_in, reached, method, url):
    json = PATCH_BODY if method == "PATCH" else None

    assert_invalid(client.request(method, url, json=json, headers=AUTH))


def test_validation_error_does_not_echo_contract_text(client, signed_in):
    term = {"term_key": "restoration", "confirmed_value": {"scope": "비밀 특약 문장"}}
    payload = {"terms": [term, term], "complete": True}

    response = client.patch(TERMS, json=payload, headers={"Authorization": "Bearer secret-token"})

    assert_invalid(response)
    for secret in ("비밀 특약 문장", "secret-token"):
        assert secret not in response.text


# A18 계약 조건 손익 반영

EXIT = {"month": 12, "obligation_months": 6, "restoration_cost": 5_000_000}


def test_apply_request_schema():
    request = component("ContractApplyRequest")
    exit_schema = component("ContractApplyExit")

    assert request["required"] == ["exit"]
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
    for schema in (request, exit_schema):
        assert schema["additionalProperties"] is False


def test_apply_exit_matches_simulation_exit():
    # A13과 A18의 exit는 같은 규칙이다. 한쪽만 바뀌지 않게 필드를 맞춘다.
    simulation_exit = app.openapi()["components"]["schemas"]["SimulationExit"]
    apply_exit = component("ContractApplyExit")

    assert set(simulation_exit["properties"]) == set(apply_exit["properties"])
    assert set(simulation_exit["required"]) == set(apply_exit["required"])


@pytest.mark.parametrize(
    "payload",
    [
        {"exit": EXIT},
        {"exit": {"month": 1, "obligation_months": 0}},
        {"exit": {"month": 120, "obligation_months": 120}},
        {
            "exit": {
                **EXIT,
                "penalty_amount": 10_000_000,
                "penalty_covers_remaining_rent": False,
            }
        },
        {"exit": {**EXIT, "restoration_cost": None, "penalty_covers_remaining_rent": None}},
    ],
)
def test_valid_apply_reaches_the_service(client, signed_in, reached, payload):
    assert_stub(client.post(APPLY, json=payload, headers=AUTH))
    assert reached == ["apply_contract"]


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"exit": None},
        {"exit": {}},
        {"exit": {"month": 12}},
        {"exit": {"obligation_months": 6}},
        {"exit": {"month": 0, "obligation_months": 0}},
        {"exit": {"month": 121, "obligation_months": 0}},
        {"exit": {"month": 12, "obligation_months": -1}},
        {"exit": {"month": 12, "obligation_months": 121}},
        {"exit": {**EXIT, "restoration_cost": -1}},
        {"exit": {**EXIT, "penalty_amount": 10_000_000_001}},
        {"exit": {**EXIT, "unknown": 1}},
        {"exit": EXIT, "overrides": {"monthly_rent": 1}},
    ],
)
def test_invalid_apply_is_rejected(client, signed_in, payload):
    assert_invalid(client.post(APPLY, json=payload, headers=AUTH))


def test_apply_validation_error_does_not_echo_input(client, signed_in):
    payload = {"exit": {**EXIT, "restoration_cost": 987_654_321_987}}

    response = client.post(APPLY, json=payload, headers={"Authorization": "Bearer secret-token"})

    assert_invalid(response)
    for secret in ("987654321987", "secret-token"):
        assert secret not in response.text


# A19 계약 삭제


@pytest.mark.parametrize(
    ("finished", "status", "body"), [(True, 204, b""), (False, 202, b'{"status":"deleting"}')]
)
def test_delete_contract_returns_204_or_202(client, monkeypatch, finished, status, body):
    calls = []
    user_id = uuid.uuid4()

    async def fake_delete(db, store, owner, contract_id):
        calls.append((store, owner, contract_id))
        return finished

    async def fake_db():
        yield object()

    monkeypatch.setattr(service, "delete_contract", fake_delete)
    app.dependency_overrides[get_db] = fake_db
    app.dependency_overrides[get_login_user] = lambda: LoginUser(user_id, uuid.uuid4(), True)
    try:
        response = client.delete(DETAIL, headers=AUTH)
    finally:
        app.dependency_overrides.clear()

    assert (response.status_code, response.content) == (status, body)
    assert response.headers["Cache-Control"] == "no-store"
    # lifespan에서 연 임시 원본 저장소로 로그인한 사용자의 계약만 지운다.
    assert calls == [(app.state.temp_store, user_id, uuid.UUID(ID))]


@pytest.mark.parametrize("status", [404, 503])
def test_delete_contract_passes_service_errors(client, signed_in, monkeypatch, status):
    code = "not_found" if status == 404 else "service_unavailable"

    async def fake_delete(db, store, owner, contract_id):
        raise AppError(status, code, "가짜 서비스")

    monkeypatch.setattr(service, "delete_contract", fake_delete)

    response = client.delete(DETAIL, headers=AUTH)

    assert (response.status_code, response.json()["code"]) == (status, code)


# A32 계약 목록


@pytest.mark.parametrize("diagnosis", [LIST_EXAMPLE["items"][0]["diagnosis"], None])
def test_spec_example_fits_list_response(diagnosis):
    example = {**LIST_EXAMPLE, "items": [{**LIST_EXAMPLE["items"][0], "diagnosis": diagnosis}]}

    model = contract_model("ContractListResponse").model_validate(example)

    assert model.model_dump(mode="json") == example


@pytest.mark.parametrize(
    ("model", "example"),
    [
        ("ContractListItem", LIST_EXAMPLE["items"][0]),
        ("ContractListDiagnosis", LIST_EXAMPLE["items"][0]["diagnosis"]),
    ],
)
def test_list_field_examples_match_the_spec(model, example):
    # FastAPI는 명세의 예시에서 null 값을 지우므로 객체 예시 대신 필드 예시를 둔다.
    properties = component(model)["properties"]
    examples = {name: prop["examples"] for name, prop in properties.items() if "examples" in prop}

    assert examples == {name: [value] for name, value in example.items() if name != "diagnosis"}


def test_list_query_matches_diagnosis_list():
    # 목록 규칙은 공통이라 A10과 A32의 쿼리가 같다.
    contracts = operation(UPLOAD_PATH, "get")["parameters"]
    diagnoses = operation("/api/v1/diagnoses", "get")["parameters"]

    assert contracts == diagnoses


@pytest.mark.parametrize("query", ["", "?limit=1", "?limit=100&cursor=abc"])
def test_valid_list_query_reaches_the_service(client, signed_in, reached, query):
    assert_stub(client.get(UPLOAD + query, headers=AUTH))
    assert reached == ["list_contracts"]


@pytest.mark.parametrize("query", ["?limit=0", "?limit=101", "?limit=abc"])
def test_invalid_list_query_is_rejected(client, signed_in, reached, query):
    assert_invalid(client.get(UPLOAD + query, headers=AUTH))
    assert reached == []


def test_invalid_cursor_is_422(client, signed_in):
    # 커서는 DB를 쓰기 전에 검사한다.
    assert_invalid(client.get(UPLOAD + "?cursor=abc", headers=AUTH))


# A33 계약 진단 연결


def test_link_request_schema():
    request = component("ContractDiagnosisLinkRequest")

    assert set(request["properties"]) == {"diagnosis_id", "same_place_confirmed"}
    # diagnosis_id를 빠뜨린 요청이 연결 해제가 되지 않게 필수다.
    assert request["required"] == ["diagnosis_id"]
    assert is_nullable(request["properties"]["diagnosis_id"])
    assert request["additionalProperties"] is False
    assert request["examples"] == [LINK_BODY]


@pytest.mark.parametrize(
    "payload",
    [
        LINK_BODY,
        {"diagnosis_id": None},
        {"diagnosis_id": None, "same_place_confirmed": False},
        # 같은 자리 미확인은 service가 422 same_place_unconfirmed로 막는다(SCRUM-195).
        {"diagnosis_id": ID},
        {"diagnosis_id": ID, "same_place_confirmed": False},
        {"diagnosis_id": ID, "same_place_confirmed": None},
    ],
)
def test_valid_link_reaches_the_service(client, signed_in, reached, payload):
    assert_stub(client.patch(LINK, json=payload, headers=AUTH))
    assert reached == ["link_diagnosis"]


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"same_place_confirmed": True},
        {"diagnosis_id": "abc", "same_place_confirmed": True},
        {"diagnosis_id": ID, "same_place_confirmed": "true"},
        {"diagnosis_id": ID, "same_place_confirmed": 1},
        {**LINK_BODY, "unknown": 1},
    ],
)
def test_invalid_link_is_rejected(client, signed_in, reached, payload):
    assert_invalid(client.patch(LINK, json=payload, headers=AUTH))
    assert reached == []


def test_link_rejects_invalid_contract_id(client, signed_in, reached):
    url = LINK_PATH.format(contract_id="abc")

    assert_invalid(client.patch(url, json=LINK_BODY, headers=AUTH))
    assert reached == []


@pytest.mark.parametrize(
    ("method", "url", "json"), [("GET", UPLOAD, None), ("PATCH", LINK, LINK_BODY)]
)
def test_expired_session_is_401(client, signed_in, reached, monkeypatch, method, url, json):
    # 만료·폐기·탈퇴 요청 세션은 find_login이 None을 준다.
    async def no_login(*args):
        return None

    monkeypatch.setattr(auth_service, "find_login", no_login)
    del app.dependency_overrides[get_login_user]

    response = client.request(method, url, json=json, headers=AUTH)

    assert response.status_code == 401
    assert response.json()["code"] == "unauthorized"
    assert reached == []


# A41 계약서 직접 작성 (SCRUM-340)

# API 명세서 A41 요청 예시
MANUAL_BODY = {
    "terms": [
        {"term_key": "monthly_rent", "confirmed_value": 2_700_000},
        {"term_key": "start_date", "confirmed_value": "2026-12-01"},
        {"term_key": "end_date", "confirmed_value": "2028-11-30"},
    ],
    "diagnosis_id": "00000000-0000-4000-8000-000000000001",
}


def test_manual_request_schema():
    schema = component("ContractManualCreateRequest")

    assert set(schema["properties"]) == {"terms", "diagnosis_id"}
    assert schema["required"] == ["terms"]
    assert is_nullable(schema["properties"]["diagnosis_id"])
    assert schema["examples"] == [MANUAL_BODY]
    request_body = operation(MANUAL_PATH, "post")["requestBody"]
    assert set(request_body["content"]) == {"application/json"}


def test_manual_description_states_policies():
    description = operation(MANUAL_PATH, "post")["description"]

    for phrase in (
        "confirmed",
        "`diagnosis_id`",
        "404",
        "동의를 받지 않고",
        "처리 중 계약이 있어도",
    ):
        assert phrase in description


def test_manual_route_does_not_clash_with_contract_id():
    # /contracts/manual 은 POST만 있고, GET /contracts/{contract_id} 는 manual을 UUID로 막는다.
    assert set(app.openapi()["paths"][MANUAL_PATH]) == {"post"}


@pytest.mark.parametrize(
    "payload",
    [
        MANUAL_BODY,
        {"terms": MANUAL_BODY["terms"]},
        {"terms": MANUAL_BODY["terms"], "diagnosis_id": None},
        # 필수 조건 누락과 값 형식은 service가 422 terms_incomplete·invalid_term으로 막는다.
        {"terms": []},
        {"terms": [{"term_key": "monthly_rent", "confirmed_value": "abc"}]},
    ],
)
def test_valid_manual_request_reaches_the_service(client, signed_in, reached, payload):
    assert_stub(client.post(MANUAL_PATH, json=payload, headers=AUTH))
    assert reached == ["create_manual_contract"]


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"terms": None},
        {"terms": [{"term_key": "monthly_rent"}]},
        {"terms": [{"term_key": "unknown", "confirmed_value": 1}]},
        {"terms": MANUAL_BODY["terms"] * 2},
        {"terms": MANUAL_BODY["terms"], "diagnosis_id": "not-a-uuid"},
    ],
)
def test_invalid_manual_request_is_rejected(client, signed_in, reached, payload):
    assert_invalid(client.post(MANUAL_PATH, json=payload, headers=AUTH))
    assert reached == []


def test_manual_route_returns_201_with_detail(client, signed_in, monkeypatch):
    example = {**DETAIL_EXAMPLE, "status": "confirmed", "source": "manual", "findings": []}
    calls = []

    async def fake(db, user_id, body):
        calls.append(body)
        return contract_model("ContractDetailResponse").model_validate(example)

    monkeypatch.setattr(service, "create_manual_contract", fake)

    response = client.post(MANUAL_PATH, json=MANUAL_BODY, headers=AUTH)

    assert response.status_code == 201
    assert response.json() == example
    [body] = calls
    assert str(body.diagnosis_id) == MANUAL_BODY["diagnosis_id"]
    assert [t.term_key for t in body.terms] == ["monthly_rent", "start_date", "end_date"]


# A40 선택 삭제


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
    assert reached == ["delete_contracts"]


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
    app.dependency_overrides[get_login_user] = lambda: LoginUser(uuid.uuid4(), uuid.uuid4(), False)
    try:
        response = client.post(BULK_DELETE, json={"ids": [str(uuid.uuid4())]}, headers=AUTH)
    finally:
        app.dependency_overrides.clear()

    assert (response.status_code, response.json()["code"]) == (403, "terms_not_agreed")
