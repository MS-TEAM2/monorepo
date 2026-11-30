"""약관 미동의 403 `terms_not_agreed`의 명세 범위. 실제 차단은 SCRUM-183."""

from app.main import API_PREFIX, app
from tests.test_conventions import protected_operations

# API 명세 1장: 약관에 동의하지 않은 사용자도 쓸 수 있는 A28·A30·A34·A29
ALLOWED_WITHOUT_CONSENT = {
    ("GET", "/users/me"),
    ("DELETE", "/users/me"),
    ("POST", "/users/me/consent"),
    ("POST", "/auth/logout"),
}


def responses(method: str, path: str) -> dict:
    return app.openapi()["paths"][API_PREFIX + path][method.lower()]["responses"]


def test_only_routes_that_need_consent_declare_403():
    protected = set(protected_operations())
    declared = {
        (method.upper(), path.removeprefix(API_PREFIX))
        for path, operations in app.openapi()["paths"].items()
        for method, operation in operations.items()
        if "403" in operation["responses"]
    }

    assert ALLOWED_WITHOUT_CONSENT <= protected
    assert declared == protected - ALLOWED_WITHOUT_CONSENT


def test_403_uses_common_error_shape():
    schema = responses("POST", "/diagnoses")["403"]["content"]["application/json"]["schema"]

    assert schema["$ref"] == "#/components/schemas/ErrorResponse"
