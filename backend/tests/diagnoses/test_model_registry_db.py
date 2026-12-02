"""실제 PostGIS에서 생존모델 등록·활성화(SCRUM-240)와 진단·데이터 상태 연결을 확인한다.

TEST_DATABASE_URL이 없으면 건너뛴다. 그 서버에 임시 DB를 새로 만들어 마이그레이션을 적용하고
끝나면 지운다. 주소에 있는 DB의 내용은 바꾸지 않는다. 모델과 지표는 모두 가짜 값이다.
"""

import asyncio
import hashlib
import json
import os
import subprocess
import sys
import uuid
from datetime import date
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from ai_core.predict import load_survival_model
from ai_core.survival import evaluate, registry
from ai_core.survival.baseline import METRICS_FILENAME, MODEL_FILENAME, sample_labels
from ai_core.survival.contract import CATEGORY_IDS
from ai_core.survival.model import main
from app.data_status.service import get_data_status
from app.db import create_engine as create_async_engine
from app.db import create_session_factory, normalize_database_url
from app.diagnoses import service
from app.diagnoses.schemas import DiagnosisCreateRequest

SERVER_URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not SERVER_URL, reason="TEST_DATABASE_URL이 없음 (PostGIS 필요)")

REPO_ROOT = Path(__file__).resolve().parents[3]
OWNER = uuid.UUID("00000000-0000-4000-8000-0000000000a1")


def execute(url: str, sql: str, **params):
    engine = create_engine(url)
    try:
        with engine.begin() as connection:
            result = connection.execute(text(sql), params)
            return result.mappings().all() if result.returns_rows else None
    finally:
        engine.dispose()


def rows(url: str):
    return execute(url, "SELECT * FROM model_versions ORDER BY name")


def run_async(url: str, call):
    async def go():
        engine = create_async_engine(url)
        try:
            async with create_session_factory(engine)() as db:
                return await call(db)
        finally:
            await engine.dispose()

    return asyncio.run(go())


@pytest.fixture(scope="module")
def database_url():
    server = make_url(normalize_database_url(SERVER_URL))
    name = f"registry_test_{uuid.uuid4().hex[:12]}"
    admin = create_engine(server, isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f'CREATE DATABASE "{name}" TEMPLATE template0'))
    url = server.set(database=name).render_as_string(hide_password=False)
    try:
        # env.py의 로깅 설정이 다른 테스트에 번지지 않게 별도 프로세스로 실행한다.
        result = subprocess.run(
            [sys.executable, "-m", "alembic", "-c", "backend/alembic.ini", "upgrade", "head"],
            cwd=REPO_ROOT,
            env={**os.environ, "DATABASE_URL": url},
            capture_output=True,
            text=True,
        )
        assert result.returncode == 0, result.stdout + result.stderr
        execute(
            url,
            "INSERT INTO regions (dong_code, dong_name, gu_name, boundary, boundary_version, "
            "is_active) VALUES ('11110515', '청운효자동', '종로구', "
            "ST_Multi(ST_MakeEnvelope(126.96, 37.58, 126.97, 37.59, 4326)), '2026-10-01', true)",
        )
        execute(
            url,
            "INSERT INTO categories (id, name, seoul_codes, sort_order, is_active) "
            "VALUES ('cafe', '카페', ARRAY['TEST'], 1, true)",
        )
        execute(
            url,
            "INSERT INTO users (id, provider, provider_subject, terms_version, terms_agreed_at, "
            "created_at, last_login_at) "
            "VALUES (:id, 'google', 'registry', 'v1', now(), now(), now())",
            id=OWNER,
        )
        yield url
    finally:
        with admin.connect() as connection:
            connection.execute(text(f'DROP DATABASE "{name}" WITH (FORCE)'))
        admin.dispose()


@pytest.fixture(autouse=True)
def clean(database_url, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    execute(database_url, "TRUNCATE diagnoses CASCADE")
    execute(database_url, "DELETE FROM model_versions")


@pytest.fixture(scope="module")
def inputs(tmp_path_factory):
    """실제 라벨·피처와 같은 열을 가진 가짜 CSV."""
    folder = tmp_path_factory.mktemp("inputs")
    labels, features = evaluate.sample_data(rows_per_year=1800)
    km = sample_labels(rows_per_category=len(labels) // len(CATEGORY_IDS))
    for column in ("duration_days", "km_sample", "category_id", "event"):
        labels[column] = km[column].to_numpy()
    paths = folder / "labels.csv", folder / "features.csv"
    labels.to_csv(paths[0], index=False, encoding="utf-8-sig")
    features.to_csv(paths[1], index=False, encoding="utf-8-sig")
    return paths


def evaluation_file(folder: Path, inputs) -> Path:
    path = folder / "final_report.json"
    report = {
        "config": evaluate.config(),
        "data_sha256": {
            key: hashlib.sha256(file.read_bytes()).hexdigest()
            for key, file in zip(("labels", "features"), inputs, strict=True)
        },
        "selected": "logistic_spot",
        "final_passes": True,
        "replace_baseline": True,
        "service_method": "logistic",
        "stage": {
            "n": 100,
            "models": {
                "logistic_spot": {
                    "brier": 0.1,
                    "auc": 0.6,
                    "calibration": {"mean_gap": 0.01, "ece": 0.02},
                }
            },
        },
    }
    path.write_text(json.dumps(report), encoding="utf-8")
    return path


def train(folder: Path, inputs, *extra: str) -> int:
    args = ["--labels", str(inputs[0]), "--features", str(inputs[1]), "--out", str(folder / "out")]
    return main([*args, "--evaluation", str(evaluation_file(folder, inputs)), *extra])


def entry(name="logistic-a", digest="a" * 64) -> registry.Entry:
    return registry.Entry(
        name=name,
        data_until=date(2026, 11, 1),
        artifact_sha256=digest,
        metrics={"12개월 AUC (2025 시험)": 0.6},
    )


@pytest.fixture
def engine(database_url):
    engine = create_engine(database_url)
    yield engine
    engine.dispose()


def active_names(url: str) -> list[str]:
    return [row["name"] for row in rows(url) if row["is_active"]]


def test_training_registers_inactive_row_and_second_register_skips(
    database_url, inputs, tmp_path, monkeypatch
):
    monkeypatch.setenv("DATABASE_URL", database_url)

    assert train(tmp_path, inputs) == 0

    model_file = tmp_path / "out" / MODEL_FILENAME
    [row] = rows(database_url)
    assert row["artifact_sha256"] == hashlib.sha256(model_file.read_bytes()).hexdigest()
    assert row["name"] == load_survival_model(model_file).version
    assert (row["method"], row["is_active"]) == ("logistic", False)
    assert row["data_until"] == load_survival_model(model_file).baseline.data_as_of
    assert row["metrics"]["12개월 평가 매장 수 (2025 시험)"] == 100

    again = [
        "register",
        "--model",
        str(model_file),
        "--report",
        str(tmp_path / "out" / METRICS_FILENAME),
        "--evaluation",
        str(tmp_path / "final_report.json"),
    ]
    assert registry.main(again) == 0
    assert rows(database_url) == [row]


def test_no_register_leaves_table_empty(database_url, inputs, tmp_path, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", database_url)

    assert train(tmp_path, inputs, "--no-register") == 0

    assert rows(database_url) == []


def test_failed_registration_can_be_retried_without_training(
    database_url, inputs, tmp_path, monkeypatch
):
    execute(database_url, "ALTER TABLE model_versions RENAME TO model_versions_hidden")
    try:
        monkeypatch.setenv("DATABASE_URL", database_url)
        assert train(tmp_path, inputs) == 1
    finally:
        execute(database_url, "ALTER TABLE model_versions_hidden RENAME TO model_versions")
    model_file = tmp_path / "out" / MODEL_FILENAME
    saved = model_file.read_bytes()

    assert registry.register_files(
        database_url,
        model_file,
        tmp_path / "out" / METRICS_FILENAME,
        tmp_path / "final_report.json",
    )

    assert model_file.read_bytes() == saved
    [row] = rows(database_url)
    assert row["artifact_sha256"] == hashlib.sha256(saved).hexdigest()


@pytest.mark.parametrize(
    "conflict", [entry(digest="b" * 64), entry(name="logistic-b")], ids=["name", "hash"]
)
def test_half_matching_row_is_refused_and_kept(database_url, engine, conflict):
    assert registry.register(engine, entry()) is True
    before = rows(database_url)
    assert registry.register(engine, entry()) is False

    with pytest.raises(registry.RegistryError):
        registry.register(engine, conflict)

    assert rows(database_url) == before


def test_activation_switches_one_row_and_is_repeatable(database_url, engine):
    registry.register(engine, entry())
    registry.register(engine, entry("logistic-b", "b" * 64))

    assert registry.activate(engine, "a" * 64) is True
    assert registry.activate(engine, "a" * 64) is False
    assert active_names(database_url) == ["logistic-a"]
    assert registry.activate(engine, "b" * 64) is True
    assert active_names(database_url) == ["logistic-b"]
    # 이전 모델로 되돌릴 수 있다.
    assert registry.activate(engine, "a" * 64) is True
    assert active_names(database_url) == ["logistic-a"]

    with pytest.raises(registry.RegistryError):
        registry.activate(engine, "c" * 64)
    assert active_names(database_url) == ["logistic-a"]


def test_failed_activation_keeps_previous_model(database_url, engine):
    registry.register(engine, entry())
    registry.register(engine, entry("logistic-b", "b" * 64))
    registry.activate(engine, "a" * 64)
    # 기존 행을 끈 다음, 새 행을 켜는 순간에 실패시킨다.
    execute(
        database_url,
        "CREATE FUNCTION reject_activation() RETURNS trigger LANGUAGE plpgsql AS "
        "$$ BEGIN IF NEW.is_active THEN RAISE EXCEPTION 'rejected'; END IF; RETURN NEW; END $$",
    )
    execute(
        database_url,
        "CREATE TRIGGER reject_activation BEFORE UPDATE ON model_versions "
        "FOR EACH ROW EXECUTE FUNCTION reject_activation()",
    )
    try:
        with pytest.raises(Exception, match="rejected"):
            registry.activate(engine, "b" * 64)
        assert active_names(database_url) == ["logistic-a"]
    finally:
        execute(database_url, "DROP TRIGGER reject_activation ON model_versions")
        execute(database_url, "DROP FUNCTION reject_activation()")


def test_activate_command_uses_file_hash(database_url, engine, tmp_path, monkeypatch):
    model_file = tmp_path / MODEL_FILENAME
    model_file.write_bytes(b"not a pickle")  # 지정할 때는 모델을 읽지 않는다
    command = ["activate", "--model", str(model_file)]
    monkeypatch.setenv("DATABASE_URL", database_url)

    assert registry.main(command) == 1

    registry.register(engine, entry(digest=hashlib.sha256(b"not a pickle").hexdigest()))
    assert [registry.main(command), registry.main(command)] == [0, 0]
    assert active_names(database_url) == ["logistic-a"]


def test_registered_model_links_diagnosis_and_data_status(
    database_url, inputs, tmp_path, monkeypatch
):
    monkeypatch.setenv("DATABASE_URL", database_url)
    monkeypatch.setattr(service.settings, "survival_location_history", True)
    assert train(tmp_path, inputs) == 0
    model_file = tmp_path / "out" / MODEL_FILENAME
    model = load_survival_model(model_file)
    [row] = rows(database_url)
    assert run_async(database_url, get_data_status).model is None  # 지정하기 전

    request = DiagnosisCreateRequest.model_validate(
        {
            "address": "예시 주소",
            "lat": 37.585,
            "lng": 126.965,
            "category_id": "cafe",
            "area_sqm": 33,
            "costs": {
                "monthly_rent": 2_500_000,
                "rent_vat_included": False,
                "management_fee": 300_000,
                "labor_cost": 3_000_000,
                "other_fixed_cost": 1_200_000,
                "variable_cost_rate": 0.4,
                "expected_monthly_sales": 13_000_000,
            },
        }
    )
    created = run_async(
        database_url, lambda db: service.create_diagnosis(db, OWNER, request, model)
    )
    assert created.survival.model_version == model.version
    [diagnosis] = execute(database_url, "SELECT model_version_id FROM diagnoses")
    assert diagnosis["model_version_id"] == row["id"]

    assert registry.main(["activate", "--model", str(model_file)]) == 0
    status = run_async(database_url, get_data_status).model
    assert (status.version, status.method) == (model.version, "logistic")
    assert status.data_until == model.baseline.data_as_of
    assert status.metrics == row["metrics"]


@pytest.mark.parametrize("activate", [True, False])
def test_registered_file_is_used_whether_active_or_not(
    database_url, inputs, tmp_path, monkeypatch, activate
):
    monkeypatch.setenv("DATABASE_URL", database_url)
    assert train(tmp_path, inputs) == 0
    model_file = tmp_path / "out" / MODEL_FILENAME
    if activate:
        assert registry.main(["activate", "--model", str(model_file)]) == 0
    before = rows(database_url)

    model = run_verified(database_url, model_file)

    assert model.version == before[0]["name"]
    # 서버는 사용 모델 지정을 바꾸지 않는다.
    assert rows(database_url) == before


def test_unregistered_file_is_not_used_and_rows_stay(database_url, engine, tmp_path):
    registry.register(engine, entry())
    registry.activate(engine, "a" * 64)
    model_file = tmp_path / MODEL_FILENAME
    model_file.write_bytes(b"not a pickle")  # 로드하면 예외가 난다
    before = rows(database_url)

    assert run_verified(database_url, model_file) is None
    assert rows(database_url) == before


def run_verified(url: str, model_file: Path):
    async def go():
        engine = create_async_engine(url)
        try:
            factory = create_session_factory(engine)
            return await service.VerifiedSurvivalModel(model_file, factory).get()
        finally:
            await engine.dispose()

    return asyncio.run(go())
