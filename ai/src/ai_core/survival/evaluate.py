"""12개월 생존모델 비교와 교체 판정 (SCRUM-119). 스펙: specs/survival-diagnosis/spec.md R5·R6·R8

업종 Kaplan-Meier 기준선과 모델을 같은 평가 매장에서 비교한다. 서비스용 모델은 저장하지 않는다.
아래 설정과 판정 기준은 2025년 시험 전에 정했다(2026-11-30 승인). 결과를 보고 바꾸지 않는다.

- 단계: 개발 1 = 2023년 개업의 행정동 분리 교차검증, 개발 2 = 2022년 → 2024년
  (2021년은 2026-11-25 데이터 기간 결정으로 뺐다, SCRUM-279),
  최종 = 2023년 → 2025년 한 번.
- 평가 매장: 12개월 표본 중 `인허가일 + 12개월 ≤ 관측 종료일`인 곳. 라벨의 12개월 표본은
  관측이 모자란 매장 중 영업 중인 곳만 빼서, 그대로 쓰면 최근 개업이 폐업 쪽으로 치우친다.
- 검증용 기준선: 학습 매장으로 따로 만든다(확정 팝업 제외, 좌표·면적이 없어도 남김).
  관측은 `cutoff`에서 끊는다. 연도 순서 단계는 평가 연도 전날이고, 교차검증은 2024-12-31이다.
- 후보: 로지스틱의 자리 이력 정의(좌표 2m, 주소) 중 두 개발 단계의 Brier 평균이 낮은 쪽.
  같으면 2m를 고른다. 반경 피처와 LightGBM은 비교용이라 후보가 되지 않는다.
- 보정 유지: |평균 예측 − 실제 비율|과 ECE(예측값 10분위)가 모두 기준선보다
  CALIBRATION_TOLERANCE 넘게 나빠지지 않음.
- 교체: 두 개발 단계와 2025년 시험 모두 Brier 5% 이상 개선과 보정 유지.

    uv run python -m ai_core.survival.evaluate               # 내장 가짜 샘플 (스모크 테스트)
    # 개발 검증 (2025년 개업은 읽자마자 버린다)
    uv run python -m ai_core.survival.evaluate --labels <csv> --features <csv> --out <폴더>
    # 2025년 시험. 개발 검증과 같은 --out에 한 번만
    uv run python -m ai_core.survival.evaluate --labels <csv> --features <csv> --out <폴더> --final
    # LightGBM 비교는 의존성을 추가하지 않고 임시로 설치해 실행한다
    uv run --with lightgbm python -m ai_core.survival.evaluate ...
"""

import argparse
import hashlib
import importlib.util
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import sklearn
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, roc_auc_score
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from ai_core.survival.baseline import has_area, kaplan_meier
from ai_core.survival.contract import CATEGORY_IDS
from ai_core.survival.features import ADDR_SPOT_COLUMNS, RADIUS_COLUMNS, SPOT_COLUMNS

SEED = 42
FIRST_TEST_YEAR_FINAL = 2025
CV_FOLDS = 5
CV_YEAR = 2023
CV_CUTOFF = "2024-12-31"
MIN_BRIER_IMPROVEMENT = 0.05
CALIBRATION_TOLERANCE = 0.01
CALIBRATION_BINS = 10
BOOTSTRAP_ROUNDS = 1000
# 라벨의 공통 제외 사유. 이 사유가 아니면 Kaplan-Meier 표본이 될 수 있다.
COMMON_EXCLUSIONS = (
    "not_target",
    "missing_licensed_on",
    "date_inverted",
    "unmapped_category",
    "temporary_name_hanshi",
    "closed_without_date",
)
# 후보가 될 수 있는 설정. 앞에 있는 것이 동률일 때 이긴다.
SELECTABLE = ("logistic_spot", "logistic_addr")
FEATURE_SETS = {
    "spot": SPOT_COLUMNS,
    "addr": ADDR_SPOT_COLUMNS,
    "spot_radius": [*SPOT_COLUMNS, *RADIUS_COLUMNS],
}
LOGISTIC_PARAMS = {"C": 1.0, "max_iter": 2000}
LGBM_PARAMS = {
    "n_estimators": 300,
    "learning_rate": 0.02,
    "num_leaves": 15,
    "min_child_samples": 200,
    "random_state": SEED,
    "deterministic": True,
    "force_col_wise": True,
    "verbose": -1,
}
DEV_REPORT = "dev_report.json"
FINAL_REPORT = "final_report.json"
KEYS = ["source", "management_no"]
LABEL_USED = [
    *KEYS, "category_id", "licensed_on", "closed_on", "obs_end", "cohort_year", "event",
    "dong_code", "area_sqm", "popup_confirmed", "m12_sample", "m12_exclude_reason", "label_12m",
]  # fmt: skip
FEATURE_USED = [*KEYS, *SPOT_COLUMNS, *ADDR_SPOT_COLUMNS, *RADIUS_COLUMNS]


# ---------- 데이터 ----------
def join(labels: pd.DataFrame, features: pd.DataFrame) -> pd.DataFrame:
    for name, frame, used in (("라벨", labels, LABEL_USED), ("피처", features, FEATURE_USED)):
        missing = sorted(set(used) - set(frame.columns))
        if missing:
            raise ValueError(f"{name}에 필요한 열이 없습니다: {missing}")
    for column in ("event", "m12_sample", "popup_confirmed"):
        if not pd.api.types.is_bool_dtype(labels[column]):
            raise ValueError(f"{column} 열은 True·False 값이어야 합니다")
    data = labels[LABEL_USED].merge(features[FEATURE_USED], on=KEYS, validate="one_to_one")
    if len(data) != len(labels):
        raise ValueError("라벨과 피처의 매장이 일치하지 않습니다")
    for column in ("licensed_on", "closed_on", "obs_end"):
        data[column] = pd.to_datetime(data[column])
    return data


def _twelve_months_after(licensed_on: pd.Series) -> pd.Series:
    return licensed_on + pd.DateOffset(months=12)


def model_rows(data: pd.DataFrame, years: tuple[int, ...], cutoff=None) -> pd.DataFrame:
    """12개월 표본 중 결과를 끝까지 알 수 있는 매장. `cutoff`를 주면 그날까지 알 수 있어야 한다."""
    known_until = data["obs_end"]
    if cutoff is not None:
        known_until = known_until.clip(upper=pd.Timestamp(cutoff))
    keep = (
        data["m12_sample"]
        & data["cohort_year"].isin(years)
        & (_twelve_months_after(data["licensed_on"]) <= known_until)
    )
    return data[keep]


def baseline_rows(data: pd.DataFrame, years: tuple[int, ...], cutoff) -> pd.DataFrame:
    """검증용 Kaplan-Meier 표본. `cutoff` 뒤의 일은 모르는 것으로 만든다.

    서비스 기준선과 같게 확정 팝업과 면적 없는 매장을 뺀다(SCRUM-278).
    """
    cutoff = pd.Timestamp(cutoff)
    keep = (
        data["cohort_year"].isin(years)
        & ~data["m12_exclude_reason"].isin(COMMON_EXCLUSIONS)
        & ~data["popup_confirmed"]
        & has_area(data["area_sqm"])  # 서비스 기준선과 같은 표본 규칙(SCRUM-278)
        & (data["licensed_on"] <= cutoff)
    )
    rows = data[keep].copy()
    observed_until = rows["obs_end"].clip(upper=cutoff)
    rows["event"] = rows["event"] & (rows["closed_on"] <= observed_until)
    end = rows["closed_on"].where(rows["event"], observed_until)
    rows["duration_days"] = (end - rows["licensed_on"]).dt.days
    return rows


def baseline_predict(train: pd.DataFrame, test: pd.DataFrame) -> np.ndarray:
    """업종별 12개월 생존율을 평가 매장에 붙인다."""
    survival = {
        category: kaplan_meier(g["duration_days"].to_numpy(), g["event"].to_numpy())
        .estimates[0]
        .survival
        for category, g in train.groupby("category_id")
    }
    predicted = test["category_id"].map(survival)
    if predicted.isna().any():
        raise ValueError("기준선 학습에 없는 업종이 평가 데이터에 있습니다")
    return predicted.to_numpy(float)


# ---------- 모델 ----------
def design(rows: pd.DataFrame, feature_set: str) -> pd.DataFrame:
    """업종(원-핫), 면적과 자리·반경 수(로그). 결측은 채우지 않고 멈춘다."""
    columns = ["area_sqm", *FEATURE_SETS[feature_set]]
    values = rows[columns].astype(float)
    if values.isna().any().any():
        missing = values.isna().sum()
        raise ValueError(f"피처에 빈 값이 있습니다: {missing[missing > 0].to_dict()}")
    onehot = {f"cat_{c}": (rows["category_id"] == c).astype(float) for c in CATEGORY_IDS}
    return pd.concat([np.log1p(values), pd.DataFrame(onehot, index=rows.index)], axis=1)


def model_predict(name: str, train: pd.DataFrame, test: pd.DataFrame) -> np.ndarray:
    """`name` = <logistic|lightgbm>_<피처 묶음>. 반환은 12개월 생존 확률."""
    kind, feature_set = name.split("_", 1)
    if kind == "logistic":
        model = make_pipeline(StandardScaler(), LogisticRegression(**LOGISTIC_PARAMS))
    else:
        from lightgbm import LGBMClassifier

        model = LGBMClassifier(**LGBM_PARAMS)
    model.fit(design(train, feature_set), train["label_12m"].astype(int))
    return model.predict_proba(design(test, feature_set))[:, 1]


def candidate_names() -> list[str]:
    kinds = ["logistic"]
    if importlib.util.find_spec("lightgbm"):
        kinds.append("lightgbm")
    return [f"{kind}_{feature_set}" for kind in kinds for feature_set in FEATURE_SETS]


# ---------- 지표와 판정 ----------
def calibration(survived: np.ndarray, predicted: np.ndarray) -> dict:
    """전체 평균 차이와 ECE. 같은 예측값은 같은 구간에 넣어 행 순서에 흔들리지 않게 한다."""
    edges = np.unique(np.quantile(predicted, np.linspace(0, 1, CALIBRATION_BINS + 1)))
    index = np.searchsorted(edges[1:-1], predicted, side="left")
    bins = []
    for i in np.unique(index):
        mask = index == i
        bins.append(
            {
                "n": int(mask.sum()),
                "predicted": float(predicted[mask].mean()),
                "observed": float(survived[mask].mean()),
            }
        )
    ece = sum(b["n"] * abs(b["predicted"] - b["observed"]) for b in bins) / len(survived)
    return {
        "mean_gap": float(abs(predicted.mean() - survived.mean())),
        "ece": float(ece),
        "bins": bins,
    }


def metrics(survived: np.ndarray, predicted: np.ndarray) -> dict:
    return {
        "brier": float(brier_score_loss(survived, predicted)),
        "auc": float(roc_auc_score(survived, predicted)),
        "mean_predicted": float(predicted.mean()),
        "calibration": calibration(survived, predicted),
    }


def verdict(model: dict, base: dict) -> dict:
    improvement = 1 - model["brier"] / base["brier"]
    maintained = all(
        model["calibration"][k] <= base["calibration"][k] + CALIBRATION_TOLERANCE
        for k in ("mean_gap", "ece")
    )
    return {
        "brier_improvement": float(improvement),
        "calibration_maintained": bool(maintained),
        "passes": bool(improvement >= MIN_BRIER_IMPROVEMENT and maintained),
    }


def bootstrap_improvement(survived: np.ndarray, model: np.ndarray, base: np.ndarray) -> list:
    """Brier 개선율의 95% 범위(같은 매장을 다시 뽑음). 판정에는 쓰지 않고 기록만 한다."""
    rng = np.random.default_rng(SEED)
    model_error, base_error = (model - survived) ** 2, (base - survived) ** 2
    n = len(survived)
    values = []
    for _ in range(BOOTSTRAP_ROUNDS):
        i = rng.integers(0, n, n)
        values.append(1 - model_error[i].mean() / base_error[i].mean())
    return [float(v) for v in np.quantile(values, [0.025, 0.975])]


def score(test: pd.DataFrame, base: np.ndarray, predictions: dict[str, np.ndarray]) -> dict:
    survived = test["label_12m"].to_numpy(int)
    base_metrics = metrics(survived, base)
    models = {}
    for name, predicted in predictions.items():
        result = metrics(survived, predicted)
        result |= verdict(result, base_metrics)
        result["brier_improvement_95ci"] = bootstrap_improvement(survived, predicted, base)
        models[name] = result
    return {
        "n": len(test),
        "closed_within_12m": int((survived == 0).sum()),
        "baseline": base_metrics,
        "models": models,
    }


# ---------- 단계 ----------
def year_split(
    data: pd.DataFrame, train_years: tuple[int, ...], test_year: int, names: list[str]
) -> dict:
    cutoff = f"{test_year - 1}-12-31"
    train = model_rows(data, train_years, cutoff)
    test = model_rows(data, (test_year,))
    base = baseline_predict(baseline_rows(data, train_years, cutoff), test)
    result = score(test, base, {n: model_predict(n, train, test) for n in names})
    in_sample = data["m12_sample"] & (data["cohort_year"] == test_year)
    return {
        "train_years": list(train_years),
        "test_year": test_year,
        "cutoff": cutoff,
        "train_n": len(train),
        "test_dropped_not_fully_observed": int(in_sample.sum()) - len(test),
        **result,
    }


def dong_cv(data: pd.DataFrame, names: list[str]) -> dict:
    """같은 행정동이 학습과 평가에 함께 들어가지 않게 나눠, 분할 밖 예측을 모아 채점한다."""
    rows = model_rows(data, (CV_YEAR,), CV_CUTOFF)
    km = baseline_rows(data, (CV_YEAR,), CV_CUTOFF)
    groups = rows["dong_code"].astype("string").fillna("unknown")
    base = np.full(len(rows), np.nan)
    predictions = {n: np.full(len(rows), np.nan) for n in names}
    for train_i, test_i in GroupKFold(n_splits=CV_FOLDS).split(rows, groups=groups):
        train, test = rows.iloc[train_i], rows.iloc[test_i]
        held_out = set(groups.iloc[test_i])
        km_train = km[~km["dong_code"].astype("string").fillna("none").isin(held_out)]
        base[test_i] = baseline_predict(km_train, test)
        for n in names:
            predictions[n][test_i] = model_predict(n, train, test)
    return {
        "train_years": [CV_YEAR],
        "folds": CV_FOLDS,
        "dongs": int(groups.nunique()),
        "cutoff": CV_CUTOFF,
        **score(rows, base, predictions),
    }


def select(stages: dict) -> str:
    mean_brier = {
        name: np.mean([s["models"][name]["brier"] for s in stages.values()]) for name in SELECTABLE
    }
    return min(SELECTABLE, key=lambda name: mean_brier[name])  # 같으면 앞의 것


def run_dev(data: pd.DataFrame, names: list[str] | None = None) -> dict:
    data = data[data["cohort_year"] < FIRST_TEST_YEAR_FINAL]  # 시험 연도는 보지 않는다
    names = names or candidate_names()
    stages = {
        "dev_cv_by_dong": dong_cv(data, names),
        "dev_year_order": year_split(data, (2022,), 2024, names),
    }
    selected = select(stages)
    return {
        "stages": stages,
        "selected": selected,
        "selected_passes_dev": all(s["models"][selected]["passes"] for s in stages.values()),
    }


def run_final(data: pd.DataFrame, dev: dict) -> dict:
    """개발 검증에서 고른 후보 하나만 2023년 → 2025년으로 시험한다."""
    selected = dev["selected"]
    stage = year_split(data, (CV_YEAR,), FIRST_TEST_YEAR_FINAL, [selected])
    final_passes = stage["models"][selected]["passes"]
    replace = bool(dev["selected_passes_dev"] and final_passes)
    return {
        "stage": stage,
        "selected": selected,
        "selected_passes_dev": dev["selected_passes_dev"],
        "final_passes": final_passes,
        "replace_baseline": replace,
        "service_method": "logistic" if replace else "km_baseline",
    }


def config() -> dict:
    return {
        "seed": SEED,
        "min_brier_improvement": MIN_BRIER_IMPROVEMENT,
        "calibration_tolerance": CALIBRATION_TOLERANCE,
        "calibration_bins": CALIBRATION_BINS,
        "cv": {"year": CV_YEAR, "folds": CV_FOLDS, "cutoff": CV_CUTOFF},
        "logistic": LOGISTIC_PARAMS,
        "lightgbm": LGBM_PARAMS,
        "feature_sets": {k: list(v) for k, v in FEATURE_SETS.items()},
        "transform": "area_sqm·건수는 log1p, 업종은 원-핫, 로지스틱만 표준화",
        "selectable": list(SELECTABLE),
    }


def sample_data(rows_per_year: int = 1800, seed: int = SEED) -> tuple[pd.DataFrame, pd.DataFrame]:
    """스모크 테스트용 가짜 라벨·피처. 실제 생존율이나 성능이 아니다."""
    rng = np.random.default_rng(seed)
    years = np.repeat(np.arange(2021, 2026), rows_per_year)
    n = len(years)
    licensed = pd.to_datetime(pd.Series(years).astype(str) + "-01-01") + pd.to_timedelta(
        rng.integers(0, 365, n), unit="D"
    )
    obs_end = pd.Timestamp("2026-11-01")
    closed = licensed + pd.to_timedelta(rng.exponential(1500, n).astype(int) + 1, unit="D")
    event = closed <= obs_end
    twelve = licensed + pd.DateOffset(months=12)
    survived = ~(event & (closed < twelve))
    sample = obs_end >= twelve
    keys = {"source": "general", "management_no": np.arange(n).astype(str)}
    labels = pd.DataFrame(
        {
            **keys,
            "category_id": rng.choice(CATEGORY_IDS, n),
            "licensed_on": licensed,
            "closed_on": closed.where(event),
            "obs_end": obs_end,
            "cohort_year": years,
            "event": event,
            "dong_code": (11000000 + rng.integers(0, 40, n)).astype(str),
            "area_sqm": rng.uniform(10, 200, n),
            "popup_confirmed": False,
            "m12_sample": sample,
            "m12_exclude_reason": np.where(sample, None, "not_observed_12m"),
            "label_12m": pd.Series(survived.astype(int)).astype("Int64").where(sample),
        }
    )
    counts = [*SPOT_COLUMNS, *ADDR_SPOT_COLUMNS, *RADIUS_COLUMNS]
    features = pd.DataFrame({**keys, **{c: rng.poisson(3, n) for c in counts}})
    return labels, features


# ---------- 실행 ----------
def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _versions() -> dict:
    out = {"scikit-learn": sklearn.__version__, "numpy": np.__version__, "pandas": pd.__version__}
    if importlib.util.find_spec("lightgbm"):
        import lightgbm

        out["lightgbm"] = lightgbm.__version__
    return out


def _write(path: Path, report: dict) -> None:
    # "x": 이미 있으면 실패한다. 결과를 덮어쓰지 않는다.
    with path.open("x", encoding="utf-8") as f:
        f.write(json.dumps(report, ensure_ascii=False, indent=2))


def _summary(stages: dict) -> str:
    lines = []
    for stage_name, s in stages.items():
        lines.append(f"[{stage_name}] n={s['n']} 12개월 안 폐업={s['closed_within_12m']}")
        for name, m in {"km_baseline": s["baseline"], **s["models"]}.items():
            c = m["calibration"]
            line = (
                f"  {name:22s} Brier={m['brier']:.5f} AUC={m['auc']:.4f} "
                f"평균차={c['mean_gap']:.4f} ECE={c['ece']:.4f}"
            )
            if "passes" in m:
                low, high = m["brier_improvement_95ci"]
                line += (
                    f" 개선={m['brier_improvement']:+.2%} [{low:+.2%}, {high:+.2%}]"
                    f" 보정유지={m['calibration_maintained']} 통과={m['passes']}"
                )
            lines.append(line)
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m ai_core.survival.evaluate", description=__doc__
    )
    parser.add_argument("--labels", type=Path, help="survival_labels.csv (없으면 가짜 샘플)")
    parser.add_argument("--features", type=Path, help="survival_features.csv")
    parser.add_argument("--out", type=Path, help="보고서를 쓸 폴더")
    parser.add_argument("--final", action="store_true", help="2025년 시험(한 번만)")
    args = parser.parse_args(argv)
    given = [args.labels, args.features, args.out]
    if any(given) and not all(given):
        parser.error("--labels, --features, --out 은 함께 주어야 합니다")

    if not all(given):
        if args.final:
            parser.error("--final 은 실제 데이터와 --out 이 필요합니다")
        data = join(*sample_data())
        dev = run_dev(data)
        final = run_final(data, dev)
        print("가짜 샘플 결과입니다. 실제 성능이 아닙니다.")
        print(_summary(dev["stages"] | {"final": final["stage"]}))
        return 0

    target = args.out / (FINAL_REPORT if args.final else DEV_REPORT)
    if target.exists():
        parser.error(f"{target}이 이미 있습니다. 결과를 덮어쓰거나 다시 시험하지 않습니다")
    data_hash = {"labels": _sha256(args.labels), "features": _sha256(args.features)}
    meta = {"config": config(), "data_sha256": data_hash, "versions": _versions()}
    dev = None
    if args.final:
        dev_path = args.out / DEV_REPORT
        if not dev_path.exists():
            parser.error(f"개발 검증 결과가 없습니다: {dev_path}")
        dev = json.loads(dev_path.read_text(encoding="utf-8"))
        # 개발 검증 뒤에 데이터나 설정이 바뀌었으면 시험하지 않는다.
        for key in ("config", "data_sha256"):
            if dev[key] != json.loads(json.dumps(meta[key])):
                parser.error(f"개발 검증 때와 {key}이 다릅니다")

    labels = pd.read_csv(
        args.labels, encoding="utf-8-sig", dtype={"management_no": str, "dong_code": str}
    )
    features = pd.read_csv(args.features, encoding="utf-8-sig", dtype={"management_no": str})
    obs_end = pd.to_datetime(labels["obs_end"]).groupby(labels["source"]).max()
    meta["obs_end_by_source"] = {str(k): v.date().isoformat() for k, v in obs_end.items()}
    data = join(labels, features)

    result = run_final(data, dev) if args.final else run_dev(data)
    args.out.mkdir(parents=True, exist_ok=True)
    _write(target, meta | result)
    print(_summary({"final": result["stage"]} if args.final else result["stages"]))
    print(json.dumps({k: v for k, v in result.items() if k not in ("stage", "stages")}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
