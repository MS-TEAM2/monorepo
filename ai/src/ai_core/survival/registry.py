"""서비스 생존모델을 `model_versions`에 등록하고 사용 모델을 지정한다 (SCRUM-240).

- 등록한 행은 `is_active=false`다. 서버는 해시가 같은 등록 행이 있으면 모델을 쓰고(SCRUM-214),
  사용 모델 지정은 배포한 파일에 대해서만 한다(`deploy.yml`, `infra/README.md`).
- 서비스 모델 파일 하나가 한 행이다(`method=logistic`). 12개월 로지스틱(SCRUM-120)과
  1·2·3년 연차별 로지스틱(SCRUM-279, `hazard.py`)을 모두 받는다.
  파일 안의 업종 기준선은 따로 등록하지 않아,
  기준선 버전 이름이 나온 진단의 `model_version_id`는 비어 있다.
- `data_until`은 모델에 든 데이터 기준일(`baseline.data_as_of`)이다. 로지스틱 학습 결과를 관측한
  마감일(`model.TRAIN_CUTOFF`)과 다르다.
- `metrics`는 SCRUM-119의 2025년 시험 값을 옮긴다. 여기서 다시 계산하지 않는다.

`python -m ai_core.survival.model`로 학습하면 자동으로 등록한다. 아래는 따로 실행할 때 쓴다.
DB 주소는 DATABASE_URL 환경 변수로만 받고, 출력에는 서버 주소와 DB 이름만 남긴다.

    uv run python -m ai_core.survival.registry register \\
        --model <survival.joblib> --report <survival_metrics.json> --evaluation <final_report.json>
    uv run python -m ai_core.survival.registry activate --model <survival.joblib>
"""

import argparse
import hashlib
import io
import json
import math
import os
import sys
import uuid
from dataclasses import asdict, dataclass
from datetime import UTC, date, datetime
from pathlib import Path

import joblib
from sqlalchemy import (
    CHAR,
    Boolean,
    Column,
    Date,
    DateTime,
    Engine,
    MetaData,
    Table,
    Text,
    Uuid,
    or_,
    select,
    update,
)
from sqlalchemy.dialects.postgresql import JSONB, insert
from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError

from ai_core.ingest.load import make_engine
from ai_core.survival import evaluate, hazard
from ai_core.survival import model as service
from ai_core.survival.features import SPOT_COLUMNS

METHOD = "logistic"

# 마이그레이션(backend 0004)이 만든 테이블에서 쓰는 열
model_versions = Table(
    "model_versions",
    MetaData(),
    Column("id", Uuid, primary_key=True),
    Column("name", Text),
    Column("method", Text),
    Column("data_until", Date),
    Column("artifact_sha256", CHAR(64)),
    Column("metrics", JSONB),
    Column("is_active", Boolean),
    Column("created_at", DateTime(timezone=True)),
)


class RegistryError(Exception):
    """등록·지정을 거부한 이유. 메시지에는 접속 정보를 넣지 않는다."""


@dataclass(frozen=True)
class Entry:
    name: str
    data_until: date
    artifact_sha256: str
    metrics: dict[str, float]


def _require(condition: bool, message: str) -> None:
    if not condition:
        raise RegistryError(message)


def _as_json(value):
    """보고서 파일에서 읽은 값과 비교할 수 있게 JSON을 거친 모양으로 바꾼다."""
    return json.loads(json.dumps(value))


def _read_json(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise RegistryError(f"보고서를 읽을 수 없습니다: {path}") from error


def _check_report(model, report: dict) -> None:
    """학습 보고서(`survival_metrics.json`)가 이 모델 파일의 것인지 확인한다."""
    weights = report["coefficients"]["weights"]
    same_coefficients = list(weights) == list(model.columns) and all(
        math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-12)
        for a, b in zip(
            [report["coefficients"]["intercept"], *weights.values()],
            [model.coefficients.intercept, *model.coefficients.weights.tolist()],
            strict=True,
        )
    )
    curves = {
        category: {k: v for k, v in curve.items() if k != "available"}
        for category, curve in report["baseline"]["categories"].items()
    }
    _require(
        report["model_version"] == model.version
        and report["train_n"] == model.train_n
        and report["baseline"]["data_as_of"] == model.baseline.data_as_of.isoformat()
        and curves == _as_json({k: asdict(v) for k, v in model.baseline.curves.items()})
        and same_coefficients,
        "학습 보고서가 모델 파일과 다릅니다",
    )


def _check_evaluation(report: dict, evaluation: dict) -> None:
    """평가한 것과 같은 데이터·설정으로 학습했고, 그 평가가 교체를 통과했는지 확인한다."""
    _require(
        "data_sha256" in report and evaluation["data_sha256"] == report["data_sha256"],
        "평가 때와 학습 데이터가 다릅니다",
    )
    config = evaluation["config"]
    _require(config == _as_json(evaluate.config()), "평가 때와 지금 코드의 설정이 다릅니다")
    _require(
        report["train_year"] == config["cv"]["year"]
        and report["train_cutoff"] == config["cv"]["cutoff"]
        and report["logistic"] == config["logistic"]
        and config["feature_sets"][service.FEATURE_SET] == list(SPOT_COLUMNS),
        "평가 때와 모델 설정이 다릅니다",
    )
    _require(
        evaluation.get("selected") == f"logistic_{service.FEATURE_SET}"
        and evaluation.get("service_method") == METHOD
        and evaluation.get("final_passes") is True
        and evaluation.get("replace_baseline") is True,
        "평가에서 이 모델이 기준선 교체를 통과하지 않았습니다",
    )


def _metrics(evaluation: dict) -> dict[str, float]:
    """API 형식이 `dict[str, float]`라 한 단계로 담는다. 이름은 데이터 화면에 그대로 보인다."""
    stage = evaluation["stage"]
    chosen = stage["models"][evaluation["selected"]]
    return {
        "12개월 Brier (2025 시험)": round(chosen["brier"], 5),
        "12개월 AUC (2025 시험)": round(chosen["auc"], 5),
        "12개월 평균 차이 (2025 시험)": round(chosen["calibration"]["mean_gap"], 5),
        "12개월 ECE (2025 시험)": round(chosen["calibration"]["ece"], 5),
        "12개월 평가 매장 수 (2025 시험)": stage["n"],
    }


def _same_coefficients(weights: dict, intercept: float, columns, coef) -> bool:
    return list(weights) == list(columns) and all(
        math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-12)
        for a, b in zip(
            [intercept, *weights.values()],
            [coef.intercept, *coef.weights.tolist()],
            strict=True,
        )
    )


def _check_hazard(model: hazard.HazardSurvivalModel, report: dict, evaluation: dict) -> None:
    """연차별 모델(SCRUM-279): 학습 보고서·평가 보고서가 이 파일과 같은 데이터·설정인지 확인한다."""
    curves = {
        category: {k: v for k, v in curve.items() if k != "available"}
        for category, curve in report["baseline"]["categories"].items()
    }
    spec = {
        "radius_m": model.history_spec.radius_m,
        "window_months": model.history_spec.window_months,
    }
    _require(
        report["model_version"] == model.version
        and report["train_n"] == model.train_n
        and report["history_spec"] == spec
        and report.get("region", False) == model.region
        and report["baseline"]["data_as_of"] == model.baseline.data_as_of.isoformat()
        and curves == _as_json({k: asdict(v) for k, v in model.baseline.curves.items()})
        and len(report["coefficients"]) == len(model.coefficients)
        and all(
            _same_coefficients(r["weights"], r["intercept"], model.columns, c)
            for r, c in zip(report["coefficients"], model.coefficients, strict=True)
        ),
        "학습 보고서가 모델 파일과 다릅니다",
    )
    _require(
        "data_sha256" in report and evaluation["data_sha256"] == report["data_sha256"],
        "평가 때와 학습 데이터가 다릅니다",
    )
    config = evaluation["config"]
    _require(config == _as_json(hazard.config()), "평가 때와 지금 코드의 설정이 다릅니다")
    chosen = config["candidates"][config["selected"]]
    _require(
        report["logistic"] == config["logistic"]
        and {"radius_m": chosen["radius_m"], "window_months": chosen["window_months"]} == spec,
        "평가 때와 모델 설정이 다릅니다",
    )
    _require(
        evaluation.get("selected") == hazard.SELECTED
        and evaluation.get("service_method") == METHOD
        and evaluation.get("final_passes") is True
        and evaluation.get("replace_baseline") is True,
        "평가에서 이 모델이 기준선 교체를 통과하지 않았습니다",
    )


def _hazard_metrics(evaluation: dict) -> dict[str, float]:
    stage = evaluation["stage"]["12"]
    chosen = stage["models"][evaluation["selected"]]
    return {
        "12개월 Brier (2025 시험)": round(chosen["brier"], 5),
        "12개월 AUC (2025 시험)": round(chosen["auc"], 5),
        "12개월 평균 차이 (2025 시험)": round(chosen["calibration"]["mean_gap"], 5),
        "12개월 ECE (2025 시험)": round(chosen["calibration"]["ece"], 5),
        "12개월 평가 매장 수 (2025 시험)": stage["n"],
    }


def build_entry(model_path: Path, report_path: Path, evaluation_path: Path) -> Entry:
    """모델 파일·학습 보고서·평가 보고서를 대조해 등록할 값을 만든다.

    모델 파일은 pickle이라 읽는 것만으로 코드가 실행될 수 있다. 직접 만든 파일만 넘긴다.
    """
    report, evaluation = _read_json(report_path), _read_json(evaluation_path)
    try:
        content = model_path.read_bytes()
    except OSError as error:
        raise RegistryError(f"모델 파일을 읽을 수 없습니다: {model_path}") from error
    # 해시를 낸 내용과 읽은 모델이 같도록 한 번 읽은 내용을 쓴다.
    model = joblib.load(io.BytesIO(content))
    _require(
        isinstance(model, service.LogisticSurvivalModel | hazard.HazardSurvivalModel),
        "서비스 생존모델 파일이 아닙니다",
    )
    try:
        if isinstance(model, hazard.HazardSurvivalModel):
            _check_hazard(model, report, evaluation)
            metrics = _hazard_metrics(evaluation)
        else:
            _check_report(model, report)
            _check_evaluation(report, evaluation)
            metrics = _metrics(evaluation)
    except (KeyError, TypeError, AttributeError, ValueError) as error:
        raise RegistryError("보고서 형식이 맞지 않습니다") from error
    return Entry(
        name=model.version,
        data_until=model.baseline.data_as_of,
        artifact_sha256=hashlib.sha256(content).hexdigest(),
        metrics=metrics,
    )


def register(engine: Engine, entry: Entry) -> bool:
    """`is_active=false`로 등록한다. 새로 넣었으면 True, 같은 행이 이미 있으면 False.

    이름이나 해시 하나만 같은 행이 있으면 바꾸지 않고 거부한다.
    """
    table = model_versions
    with engine.begin() as conn:
        # 동시에 등록해도 UNIQUE 제약에 걸린 쪽은 아래에서 있는 행과 비교한다.
        inserted = conn.execute(
            insert(table)
            .values(
                id=uuid.uuid4(),
                method=METHOD,
                is_active=False,
                created_at=datetime.now(UTC),
                **asdict(entry),
            )
            .on_conflict_do_nothing()
            .returning(table.c.id)
        ).first()
        if inserted is not None:
            return True
        rows = conn.execute(
            select(table.c.name, table.c.artifact_sha256).where(
                or_(
                    table.c.name == entry.name,
                    table.c.artifact_sha256 == entry.artifact_sha256,
                )
            )
        ).all()
    _require(
        [tuple(row) for row in rows] == [(entry.name, entry.artifact_sha256)],
        f"이름({entry.name})과 파일 해시 중 하나만 같은 행이 이미 있습니다. 덮어쓰지 않습니다",
    )
    return False


def activate(engine: Engine, artifact_sha256: str) -> bool:
    """해시가 같은 등록 행을 사용 모델로 지정한다. 바꿨으면 True, 이미 사용 중이면 False."""
    table = model_versions
    with engine.begin() as conn:
        row = conn.execute(
            select(table.c.id, table.c.is_active)
            .where(table.c.artifact_sha256 == artifact_sha256)
            .with_for_update()
        ).first()
        _require(row is not None, "등록되지 않은 모델 파일입니다. 먼저 등록하세요")
        if row.is_active:
            return False
        # 사용 모델은 1개라(부분 UNIQUE 인덱스) 먼저 끈다. 실패하면 함께 되돌린다.
        conn.execute(update(table).where(table.c.is_active).values(is_active=False))
        conn.execute(update(table).where(table.c.id == row.id).values(is_active=True))
    return True


def _say(message: str) -> None:
    # 학습 명령의 stdout은 JSON 보고서라 안내는 stderr로 낸다.
    print(message, file=sys.stderr)


def _with_database(url: str, work) -> bool:
    """대상을 알린 뒤 `work(engine)`을 실행한다. 실패하면 이유를 알리고 False."""
    engine = None
    try:
        target = make_url(url)
        _say(f"대상 DB: {target.host}:{target.port or 5432}/{target.database}")
        engine = make_engine(url)
        _say(work(engine))
        return True
    except RegistryError as error:
        _say(f"실패: {error}")
    except (SQLAlchemyError, ValueError) as error:
        # 예외 메시지에는 접속 문자열이 섞일 수 있어 종류만 남긴다.
        _say(f"실패: DB 작업 오류({type(error).__name__}). 주소·권한·네트워크를 확인하세요")
    finally:
        if engine is not None:
            engine.dispose()
    return False


def register_files(url: str, model_path: Path, report_path: Path, evaluation_path: Path) -> bool:
    def work(engine: Engine) -> str:
        entry = build_entry(model_path, report_path, evaluation_path)
        if register(engine, entry):
            return f"등록했습니다(is_active=false): {entry.name} {entry.artifact_sha256}"
        return f"이미 등록된 파일이라 건너뜁니다: {entry.name}"

    return _with_database(url, work)


def activate_file(url: str, model_path: Path) -> bool:
    def work(engine: Engine) -> str:
        # 모델을 읽지 않고 해시만 낸다. 배포 단계에서도 부른다.
        try:
            digest = hashlib.sha256(model_path.read_bytes()).hexdigest()
        except OSError as error:
            raise RegistryError(f"모델 파일을 읽을 수 없습니다: {model_path}") from error
        if activate(engine, digest):
            return f"사용 모델로 지정했습니다: {digest}"
        return f"이미 사용 중인 모델입니다: {digest}"

    return _with_database(url, work)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m ai_core.survival.registry", description=__doc__
    )
    commands = parser.add_subparsers(dest="command", required=True)
    add = commands.add_parser("register", help="재학습 없이 기존 모델 파일을 등록")
    add.add_argument("--report", type=Path, required=True, help="survival_metrics.json")
    add.add_argument("--evaluation", type=Path, required=True, help="final_report.json")
    use = commands.add_parser("activate", help="등록한 모델 파일을 사용 모델로 지정")
    for command in (add, use):
        command.add_argument("--model", type=Path, required=True, help="survival.joblib")
    args = parser.parse_args(argv)

    url = os.environ.get("DATABASE_URL")
    if not url:
        _say("실패: DATABASE_URL 환경 변수가 없습니다")
        return 1
    if args.command == "register":
        done = register_files(url, args.model, args.report, args.evaluation)
    else:
        done = activate_file(url, args.model)
    return 0 if done else 1


if __name__ == "__main__":
    sys.exit(main())
