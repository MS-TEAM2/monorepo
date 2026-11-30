"""서비스용 생존모델: 12개월 로지스틱 + 업종 Kaplan-Meier (SCRUM-120). 스펙 R1·R2·R5·R6

- 12개월: 면적과 자리 이력이 있으면 로지스틱(`method=logistic`, `scope=location_category`),
  하나라도 없으면 업종 기준선이고 요인은 비운다.
  100m 팝업 규칙으로는 나누지 않는다(2026-11-30 결정).
- 24·36개월과 `자료 부족` 판정은 업종 기준선(`baseline.py`)을 그대로 쓴다.
- 학습: SCRUM-119의 2025년 시험과 같은 구성(2023년 개업, 업종·면적·좌표 2m 자리 이력).
- 12개월 범위: 학습 매장을 다시 뽑아 다시 학습한 95% 부트스트랩. 개별 점포의 결과 범위가 아니라
  추정값의 불확실성이다.
- 요인: 학습 평균 대비 로그 오즈 기여. 인과관계가 아니다. 자리 이력 값 3개는 서로 상관이 커서
  하나씩 보면 부호가 뒤집혀 보이므로 합쳐서 한 요인으로 낸다. 업종은 기준선에 반영돼 있어 뺀다.

    uv run python -m ai_core.survival.model                 # 내장 가짜 샘플 (스모크 테스트)
    uv run python -m ai_core.survival.model --labels <csv> --features <csv> --out <폴더>
"""

import argparse
import json
import sys
import tempfile
from dataclasses import asdict, dataclass, replace
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from ai_core.survival import evaluate
from ai_core.survival.baseline import (
    INTERVAL_LEVEL,
    METRICS_FILENAME,
    MODEL_FILENAME,
    KaplanMeierBaseline,
    baseline_report,
    fit_baseline,
    sample_labels,
)
from ai_core.survival.contract import Factor, SurvivalQuery, SurvivalResult
from ai_core.survival.features import SPOT_COLUMNS

TRAIN_YEAR = evaluate.CV_YEAR  # 2023
TRAIN_CUTOFF = evaluate.CV_CUTOFF  # 2023년 개업의 12개월 결과를 모두 알 수 있는 날
FEATURE_SET = "spot"
BOOTSTRAP_ROUNDS = 1000
# 요인 이름 → 합칠 설계행렬 열. 여기에 없는 열(업종)은 요인으로 내지 않는다.
FACTOR_GROUPS = {
    "매장 면적": ("area_sqm",),
    "같은 자리의 개업·폐업 이력": tuple(SPOT_COLUMNS),
}


@dataclass(frozen=True)
class Coefficients:
    """원래 눈금(표준화 전)의 로지스틱 계수. 양수면 12개월 생존 쪽이다."""

    intercept: float
    weights: np.ndarray


def _fit(x: np.ndarray, y: np.ndarray) -> Coefficients:
    """SCRUM-119의 `evaluate.model_predict`와 같은 표준화 + 로지스틱."""
    pipeline = make_pipeline(StandardScaler(), LogisticRegression(**evaluate.LOGISTIC_PARAMS))
    pipeline.fit(x, y)
    scaler, logistic = pipeline[0], pipeline[1]
    weights = logistic.coef_[0] / scaler.scale_
    return Coefficients(float(logistic.intercept_[0] - weights @ scaler.mean_), weights)


def _sigmoid(value):
    return 1 / (1 + np.exp(-value))


@dataclass(frozen=True)
class LogisticSurvivalModel:
    """`contract.SurvivalModel` 구현. 계수와 업종 곡선만 담고 매장 자료는 담지 않는다."""

    version: str
    baseline: KaplanMeierBaseline
    columns: tuple[str, ...]  # `evaluate.design`의 열 순서
    means: np.ndarray  # 학습 평균. 요인 기여의 기준점
    coefficients: Coefficients
    boot_intercepts: np.ndarray
    boot_weights: np.ndarray  # (반복 수, 열 수)
    train_n: int

    def _design(self, query: SurvivalQuery) -> np.ndarray:
        """학습과 같은 변환(`evaluate.design`)으로 입력 한 건을 만든다."""
        history = query.location_history
        row = {"category_id": query.category_id, "area_sqm": query.area_sqm}
        row |= {column: getattr(history, column) for column in SPOT_COLUMNS}
        return evaluate.design(pd.DataFrame([row]), FEATURE_SET)[list(self.columns)].to_numpy()[0]

    def _factors(self, x: np.ndarray) -> tuple[Factor, ...]:
        contributions = self.coefficients.weights * (x - self.means)
        factors = []
        for name, columns in FACTOR_GROUPS.items():
            total = round(float(sum(contributions[self.columns.index(c)] for c in columns)), 4)
            if total:
                direction = "positive" if total > 0 else "risk"
                factors.append(Factor(name=name, direction=direction, contribution=abs(total)))
        return tuple(sorted(factors, key=lambda f: f.contribution, reverse=True))

    def predict_survival(self, query: SurvivalQuery) -> SurvivalResult:
        base = self.baseline.predict_survival(query)
        if not base.available:
            return base
        if query.area_sqm is None or query.location_history is None:
            return replace(base, model_version=self.version)

        x = self._design(query)
        probability = float(_sigmoid(self.coefficients.intercept + self.coefficients.weights @ x))
        tail = (1 - INTERVAL_LEVEL) / 2
        lower, upper = np.quantile(
            _sigmoid(self.boot_intercepts + self.boot_weights @ x), [tail, 1 - tail]
        )
        first = replace(
            base.points[0],
            method="logistic",
            scope="location_category",
            probability=round(probability, 4),
            # 백분위 범위는 드물게 점 추정을 벗어날 수 있어 점 추정을 포함하게 넓힌다.
            lower=round(min(float(lower), probability), 4),
            upper=round(max(float(upper), probability), 4),
        )
        return replace(
            base,
            model_version=self.version,
            points=(first, *base.points[1:]),
            factors=self._factors(x),
        )


def training_rows(data: pd.DataFrame) -> pd.DataFrame:
    """`evaluate.join`한 표에서 서비스 모델의 학습 매장을 고른다."""
    rows = evaluate.model_rows(data, (TRAIN_YEAR,), TRAIN_CUTOFF)
    if rows.empty:
        raise ValueError(f"{TRAIN_YEAR}년 개업 학습 매장이 없습니다")
    return rows


def fit_model(
    data: pd.DataFrame,
    baseline: KaplanMeierBaseline,
    version: str | None = None,
    rounds: int = BOOTSTRAP_ROUNDS,
) -> LogisticSurvivalModel:
    rows = training_rows(data)
    design = evaluate.design(rows, FEATURE_SET)
    x, y = design.to_numpy(), rows["label_12m"].to_numpy(int)
    rng = np.random.default_rng(evaluate.SEED)
    resampled = []
    for _ in range(rounds):
        i = rng.integers(0, len(y), len(y))
        resampled.append(_fit(x[i], y[i]))
    return LogisticSurvivalModel(
        version=version or f"logistic-{TRAIN_YEAR}-{baseline.data_as_of:%Y%m%d}",
        baseline=baseline,
        columns=tuple(design.columns),
        means=x.mean(axis=0),
        coefficients=_fit(x, y),
        boot_intercepts=np.array([c.intercept for c in resampled]),
        boot_weights=np.array([c.weights for c in resampled]),
        train_n=len(rows),
    )


def model_report(model: LogisticSurvivalModel, data: pd.DataFrame, labels: pd.DataFrame) -> dict:
    """실험 기록에 남길 값. 성능 지표는 SCRUM-119 평가의 것이라 여기서 다시 계산하지 않는다."""
    rows = training_rows(data)
    predicted = _sigmoid(
        model.coefficients.intercept
        + evaluate.design(rows, FEATURE_SET).to_numpy() @ model.coefficients.weights
    )
    return {
        "model_version": model.version,
        "train_year": TRAIN_YEAR,
        "train_cutoff": TRAIN_CUTOFF,
        "train_n": model.train_n,
        "train_closed_within_12m": int((rows["label_12m"] == 0).sum()),
        "train_mean_predicted": float(predicted.mean()),
        "logistic": evaluate.LOGISTIC_PARAMS,
        "coefficients": asdict(model.coefficients)
        | {"weights": dict(zip(model.columns, model.coefficients.weights.tolist(), strict=True))},
        "interval": {
            "level": INTERVAL_LEVEL,
            "method": "bootstrap percentile",
            "rounds": len(model.boot_intercepts),
            "seed": evaluate.SEED,
        },
        "baseline": baseline_report(model.baseline, labels),
    }


# ---------- 실행 ----------
def main(argv: list[str] | None = None) -> int:
    # `python -m` 으로 실행하면 이 파일은 `__main__` 이라, 백엔드가 읽을 수 있게 정식 모듈을 쓴다.
    from ai_core.survival import model as service

    parser = argparse.ArgumentParser(prog="python -m ai_core.survival.model", description=__doc__)
    parser.add_argument("--labels", type=Path, help="survival_labels.csv (없으면 가짜 샘플)")
    parser.add_argument("--features", type=Path, help="survival_features.csv")
    parser.add_argument("--out", type=Path, help="모델과 보고서를 쓸 폴더")
    args = parser.parse_args(argv)
    given = [args.labels, args.features, args.out]
    if (args.labels or args.features) and not all(given):
        parser.error("--labels, --features, --out 은 함께 주어야 합니다")

    # 샘플 모델이 서비스 경로에 섞이지 않게, --out 이 없으면 임시 폴더에 쓰고 지운다.
    with tempfile.TemporaryDirectory() as scratch:
        out = args.out or Path(scratch)
        targets = [out / MODEL_FILENAME, out / METRICS_FILENAME]
        if any(path.exists() for path in targets):
            parser.error(f"{out}에 이미 결과가 있습니다. 덮어쓰지 않으니 다른 폴더를 주세요")

        if args.labels:
            labels = pd.read_csv(
                args.labels, encoding="utf-8-sig", dtype={"management_no": str, "dong_code": str}
            )
            features = pd.read_csv(
                args.features, encoding="utf-8-sig", dtype={"management_no": str}
            )
            data = evaluate.join(labels, features)
            model = service.fit_model(data, fit_baseline(labels))
        else:
            labels = sample_labels()
            data = evaluate.join(*evaluate.sample_data())
            baseline = fit_baseline(labels, version="km-baseline-sample")
            model = service.fit_model(data, baseline, version="logistic-sample", rounds=20)
        report = service.model_report(model, data, labels)
        if args.labels:
            report["data_sha256"] = {
                "labels": evaluate._sha256(args.labels),
                "features": evaluate._sha256(args.features),
            }

        out.mkdir(parents=True, exist_ok=True)
        joblib.dump(model, targets[0])
        text = json.dumps(report, ensure_ascii=False, indent=2)
        targets[1].write_text(text, encoding="utf-8")
        print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
