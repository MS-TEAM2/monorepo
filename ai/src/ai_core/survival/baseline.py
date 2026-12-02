"""업종별 Kaplan-Meier 기준선 (SCRUM-117). 스펙: specs/survival-diagnosis/spec.md R1·R5·R7

서울 업종 단위의 12·24·36개월 생존율과 범위를 낸다. 면적·좌표·자리 이력은 쓰지 않는다.

- 표본: 라벨의 `km_sample` 중 확정 팝업(`popup_confirmed`)과 면적 0·결측 매장을 뺀다
  (팝업 2026-11-30, 면적 2026-12-02 결정, SCRUM-278). 면적 없는 매장은 행사·임시 등록으로
  보이는 곳이 많아 기준선을 낮춘다. 의심 팝업과 다시 개업 의심은 남긴다.
  라벨 파일과 `label_report.json`은 바꾸지 않는다.
- 범위: Greenwood 분산, log-log 변환, 95%.
- 자료 부족: 36개월 위험 집합이 MIN_AT_RISK 미만인 업종, 데이터 기준일보다 앞선 `as_of`.

    uv run python -m ai_core.survival.baseline                 # 내장 가짜 샘플 (스모크 테스트)
    uv run python -m ai_core.survival.baseline --labels <survival_labels.csv> --out <폴더>
"""

import argparse
import json
import sys
import tempfile
from dataclasses import asdict, dataclass
from datetime import date
from pathlib import Path
from statistics import NormalDist

import joblib
import numpy as np
import pandas as pd

from ai_core.survival.contract import (
    CATEGORY_IDS,
    HORIZON_MONTHS,
    REASON_INSUFFICIENT_DATA,
    SurvivalPoint,
    SurvivalQuery,
    SurvivalResult,
)

MODEL_FILENAME = "survival.joblib"  # 백엔드 설정 survival_model_path 의 파일 이름
METRICS_FILENAME = "survival_metrics.json"  # 분류 모델의 metrics.json 과 겹치지 않게
INTERVAL_LEVEL = 0.95
MIN_AT_RISK = 100  # 36개월 위험 집합의 최소 크기
HORIZON_DAYS = {12: 365, 24: 730, 36: 1095}
REQUIRED_COLUMNS = (
    "source", "category_id", "duration_days", "event", "obs_end", "km_sample", "popup_confirmed",
    "area_sqm",
)  # fmt: skip


def has_area(area: pd.Series) -> pd.Series:
    """면적이 있는 매장. 라벨의 `area_missing_or_zero`(결측·0 이하)와 같은 기준이다."""
    return pd.to_numeric(area, errors="coerce") > 0


@dataclass(frozen=True)
class Estimate:
    month: int
    survival: float
    lower: float | None  # 그 시점까지 폐업이 없거나 생존율이 0이면 범위를 계산할 수 없다
    upper: float | None
    at_risk: int


@dataclass(frozen=True)
class Curve:
    sample_size: int
    events: int
    estimates: tuple[Estimate, ...]  # HORIZON_MONTHS 순서


def kaplan_meier(duration: np.ndarray, event: np.ndarray) -> Curve:
    """한 업종의 12·24·36개월 생존율과 범위."""
    t = np.asarray(duration, dtype=float)
    e = np.asarray(event, dtype=bool)
    times, deaths = np.unique(t[e], return_counts=True)
    at_risk = len(t) - np.searchsorted(np.sort(t), times, side="left")
    survival = np.cumprod(1 - deaths / at_risk)
    with np.errstate(divide="ignore"):
        greenwood = np.cumsum(deaths / (at_risk * (at_risk - deaths)))
    z = NormalDist().inv_cdf(0.5 + INTERVAL_LEVEL / 2)

    estimates = []
    for month in HORIZON_MONTHS:
        days = HORIZON_DAYS[month]
        k = int(np.searchsorted(times, days, side="right"))
        value = float(survival[k - 1]) if k else 1.0
        lower = upper = None
        if 0 < value < 1:
            se = np.sqrt(greenwood[k - 1]) / abs(np.log(value))
            lower = float(value ** np.exp(z * se))
            upper = float(value ** np.exp(-z * se))
        estimates.append(Estimate(month, value, lower, upper, int((t >= days).sum())))
    return Curve(sample_size=len(t), events=int(e.sum()), estimates=tuple(estimates))


@dataclass(frozen=True)
class KaplanMeierBaseline:
    """`contract.SurvivalModel` 구현. 업종별 곡선만 담고 매장 자료는 담지 않는다."""

    version: str
    data_as_of: date  # 라벨의 가장 늦은 관측 종료일
    curves: dict[str, Curve]

    def predict_survival(self, query: SurvivalQuery) -> SurvivalResult:
        curve = self.curves.get(query.category_id)
        if (
            curve is None
            or curve.estimates[-1].at_risk < MIN_AT_RISK
            # 기준일에 아직 없던 자료로 만든 값은 주지 않는다 (스펙 R8)
            or query.as_of < self.data_as_of
        ):
            return SurvivalResult.unavailable(REASON_INSUFFICIENT_DATA)
        points = tuple(
            SurvivalPoint(
                month=p.month,
                method="km_baseline",
                scope="seoul_category",
                probability=round(p.survival, 4),
                lower=None if p.lower is None else round(p.lower, 4),
                upper=None if p.upper is None else round(p.upper, 4),
                baseline=round(p.survival, 4),
            )
            for p in curve.estimates
        )
        return SurvivalResult(
            available=True,
            model_version=self.version,
            points=points,
            interval_level=INTERVAL_LEVEL,
            sample_size=curve.sample_size,
        )


def select_sample(labels: pd.DataFrame) -> pd.DataFrame:
    """Kaplan-Meier 표본에서 확정 팝업과 면적 없는 매장을 뺀다."""
    missing = sorted(set(REQUIRED_COLUMNS) - set(labels.columns))
    if missing:
        raise ValueError(f"라벨에 필요한 열이 없습니다: {missing}")
    # 빈 값이나 다른 문자가 섞이면 참·거짓이 뒤바뀔 수 있다.
    for column in ("event", "km_sample", "popup_confirmed"):
        if not pd.api.types.is_bool_dtype(labels[column]):
            raise ValueError(f"{column} 열은 True·False 값이어야 합니다")
    sample = labels[labels["km_sample"] & ~labels["popup_confirmed"] & has_area(labels["area_sqm"])]
    if sample.empty:
        raise ValueError("Kaplan-Meier 표본이 비어 있습니다")
    unknown = sorted(set(sample["category_id"].astype(str)) - set(CATEGORY_IDS))
    if unknown:
        raise ValueError(f"지원하지 않는 업종이 있습니다: {unknown}")
    if sample["duration_days"].isna().any() or (sample["duration_days"] < 0).any():
        raise ValueError("duration_days 에 빈 값이나 음수가 있습니다")
    return sample


def fit_baseline(labels: pd.DataFrame, version: str | None = None) -> KaplanMeierBaseline:
    sample = select_sample(labels)
    data_as_of = pd.to_datetime(labels["obs_end"]).max().date()
    curves = {
        str(category): kaplan_meier(group["duration_days"].to_numpy(), group["event"].to_numpy())
        for category, group in sample.groupby("category_id")
    }
    return KaplanMeierBaseline(
        version=version or f"km-baseline-{data_as_of:%Y%m%d}",
        data_as_of=data_as_of,
        curves=curves,
    )


def baseline_report(model: KaplanMeierBaseline, labels: pd.DataFrame) -> dict:
    """실험 기록에 남길 값."""
    sample = select_sample(labels)
    obs_end = pd.to_datetime(labels["obs_end"]).groupby(labels["source"]).max()
    return {
        "model_version": model.version,
        "data_as_of": model.data_as_of.isoformat(),
        "obs_end_by_source": {str(k): v.date().isoformat() for k, v in obs_end.items()},
        "rule": "km_sample 에서 popup_confirmed 와 면적 0·결측 제외",
        "interval": {"level": INTERVAL_LEVEL, "method": "Greenwood, log-log"},
        "min_at_risk_36m": MIN_AT_RISK,
        "sample": len(sample),
        "events_closed": int(sample["event"].sum()),
        "censored": int((~sample["event"]).sum()),
        "popup_confirmed_removed": int((labels["km_sample"] & labels["popup_confirmed"]).sum()),
        "area_missing_removed": int(
            (labels["km_sample"] & ~labels["popup_confirmed"] & ~has_area(labels["area_sqm"])).sum()
        ),
        "categories": {
            category: asdict(curve) | {"available": curve.estimates[-1].at_risk >= MIN_AT_RISK}
            for category, curve in model.curves.items()
        },
    }


def sample_labels(rows_per_category: int = 1500, seed: int = 42) -> pd.DataFrame:
    """스모크 테스트용 가짜 라벨. 실제 생존율이 아니다."""
    rng = np.random.default_rng(seed)
    n = rows_per_category * len(CATEGORY_IDS)
    closes = rng.exponential(1500, n).astype(int) + 1
    observed = rng.integers(200, 1400, n)
    return pd.DataFrame(
        {
            "source": "general",
            "category_id": np.repeat(CATEGORY_IDS, rows_per_category),
            "duration_days": np.minimum(closes, observed),
            "event": closes <= observed,
            "obs_end": "2026-01-01",
            "km_sample": True,
            "popup_confirmed": rng.random(n) < 0.03,
            "area_sqm": np.where(rng.random(n) < 0.02, np.nan, rng.uniform(10, 200, n)),
        }
    )


# ---------- 실행 ----------
def main(argv: list[str] | None = None) -> int:
    # `python -m` 으로 실행하면 이 파일은 `__main__` 이다. 여기의 클래스로 저장하면
    # 백엔드에서 읽을 수 없으므로 정식 모듈의 것을 쓴다.
    from ai_core.survival import baseline

    parser = argparse.ArgumentParser(
        prog="python -m ai_core.survival.baseline", description=__doc__
    )
    parser.add_argument("--labels", type=Path, help="survival_labels.csv (없으면 내장 가짜 샘플)")
    parser.add_argument("--out", type=Path, help="모델과 보고서를 쓸 폴더")
    args = parser.parse_args(argv)
    if args.labels and not args.out:
        parser.error("--labels 를 쓰면 --out 이 필요합니다")
    # 샘플 모델이 서비스 경로에 섞이지 않게, --out 이 없으면 임시 폴더에 쓰고 지운다.
    with tempfile.TemporaryDirectory() as scratch:
        out = args.out or Path(scratch)
        targets = [out / MODEL_FILENAME, out / METRICS_FILENAME]
        if any(path.exists() for path in targets):
            parser.error(f"{out}에 이미 결과가 있습니다. 덮어쓰지 않으니 다른 폴더를 주세요")

        if args.labels:
            labels = pd.read_csv(args.labels, encoding="utf-8-sig")
            model = baseline.fit_baseline(labels)
        else:
            labels = baseline.sample_labels()
            model = baseline.fit_baseline(labels, version="km-baseline-sample")
        report = baseline.baseline_report(model, labels)

        out.mkdir(parents=True, exist_ok=True)
        joblib.dump(model, targets[0])
        text = json.dumps(report, ensure_ascii=False, indent=2)
        targets[1].write_text(text, encoding="utf-8")
        print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
