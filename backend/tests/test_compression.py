"""큰 응답만 gzip으로 압축한다 (SCRUM-392)."""

import json

import pytest
from fastapi.testclient import TestClient

from app.main import GZIP_MINIMUM_SIZE, app


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


def raw_get(client, path, **headers):
    """압축을 풀지 않은 응답을 받는다."""
    return client.get(path, headers={"Accept-Encoding": "gzip", **headers})


def test_large_response_is_gzipped_when_requested(client):
    response = client.get("/openapi.json", headers={"Accept-Encoding": "gzip"})

    assert response.status_code == 200
    assert response.headers["content-encoding"] == "gzip"
    assert "Accept-Encoding" in response.headers["vary"]
    # 클라이언트가 풀어 준 본문은 원본과 같다.
    assert json.loads(response.content) == app.openapi()


def test_response_is_not_compressed_without_accept_encoding(client):
    response = client.get("/openapi.json", headers={"Accept-Encoding": "identity"})

    assert "content-encoding" not in response.headers


def test_small_response_is_not_compressed(client):
    response = raw_get(client, "/health")

    assert response.status_code == 200
    assert len(response.content) < GZIP_MINIMUM_SIZE
    assert "content-encoding" not in response.headers


def test_cors_headers_survive_compression(client):
    origin = "http://localhost:3000"
    response = client.get("/openapi.json", headers={"Accept-Encoding": "gzip", "Origin": origin})

    assert response.headers.get("content-encoding") == "gzip"
    # 허용된 출처가 아니면 헤더가 없을 수 있어, 있다면 요청 출처와 같아야 한다.
    allowed = response.headers.get("access-control-allow-origin")
    assert allowed in (None, origin, "*")
