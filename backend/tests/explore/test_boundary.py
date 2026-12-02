"""A38 행정동 경계 서비스. DB 없이 가짜 세션으로 변환과 오류를 확인한다.

실제 쿼리와 경계 모양은 test_service_db.py에서 PostGIS로 확인한다.
"""

import asyncio
from datetime import date
from types import SimpleNamespace

import pytest
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import OperationalError

from app.errors import AppError
from app.explore import service
from app.explore.schemas import REGION_BOUNDARY_EXAMPLE

GEOJSON = (
    '{"type":"MultiPolygon","coordinates":'
    "[[[[126.969,37.584],[126.975,37.584],[126.975,37.589],[126.969,37.584]]]]}"
)


class FakeSession:
    """실행한 쿼리를 모으고 정해 둔 행이나 오류를 돌려준다."""

    def __init__(self, row=None, error=None):
        self.row = row
        self.error = error
        self.queries = []

    async def execute(self, query):
        self.queries.append(query)
        if self.error is not None:
            raise self.error
        return SimpleNamespace(first=lambda: self.row)


def row(**changes):
    values = {
        "dong_code": "11110515",
        "dong_name": "청운효자동",
        "gu_name": "종로구",
        "boundary_version": date(2026, 10, 1),
        "geojson": GEOJSON,
    }
    return SimpleNamespace(**(values | changes))


def get(db, dong_code="11110515"):
    return asyncio.run(service.get_region_boundary(db, dong_code))


@pytest.mark.parametrize(
    ("version", "expected"),
    [
        (
            date(2026, 10, 1),
            "통계청 SGIS 행정동 경계 (vuski/admdongkor ver20261001 가공, CC BY 4.0)",
        ),
        (
            date(2027, 4, 1),
            "통계청 SGIS 행정동 경계 (vuski/admdongkor ver20270401 가공, CC BY 4.0)",
        ),
    ],
)
def test_source_follows_the_boundary_date(version, expected):
    assert service.boundary_source(version) == expected


def test_returns_the_spec_example_shape():
    # 명세의 예시와 같은 값이 나온다(출처 문구는 기준일 2026-10-01에서 만든다).
    result = get(FakeSession(row()))

    assert result.model_dump(mode="json") == REGION_BOUNDARY_EXAMPLE


def test_source_is_built_from_the_row_date():
    result = get(FakeSession(row(boundary_version=date(2027, 4, 1))))

    assert result.boundary_version == date(2027, 4, 1)
    assert "ver20270401" in result.source


def test_missing_or_inactive_region_is_404():
    with pytest.raises(AppError) as raised:
        get(FakeSession(None), "99999999")

    assert (raised.value.status, raised.value.code) == (404, "not_found")
    assert "99999999" not in raised.value.detail


def test_database_error_is_503_without_details():
    error = OperationalError("SELECT secret-query", {}, Exception("password=secret-password"))

    with pytest.raises(AppError) as raised:
        get(FakeSession(error=error))

    assert (raised.value.status, raised.value.code) == (503, "service_unavailable")
    assert "secret" not in raised.value.detail
    assert raised.value.__cause__ is None


def test_query_reads_only_the_current_region_and_simplifies_it():
    db = FakeSession(row())

    get(db, "11110515")
    compiled = db.queries[0].compile(dialect=postgresql.dialect())
    sql = str(compiled)

    assert "ST_AsGeoJSON(ST_Multi(ST_SimplifyPreserveTopology(regions.boundary" in sql
    assert "regions.dong_code =" in sql
    assert "regions.is_active" in sql
    assert compiled.params["dong_code_1"] == "11110515"
    # 허용 오차(도)와 좌표 자릿수. 값을 바꿀 때는 응답 크기를 다시 잰다.
    assert compiled.params["ST_SimplifyPreserveTopology_1"] == service.BOUNDARY_TOLERANCE_DEG
    assert compiled.params["ST_AsGeoJSON_1"] == service.BOUNDARY_DECIMALS
    assert (service.BOUNDARY_TOLERANCE_DEG, service.BOUNDARY_DECIMALS) == (0.00004, 6)
