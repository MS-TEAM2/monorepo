"""1·2·3년 생존모델: 연차별 조건부 로지스틱 (SCRUM-279). 스펙: specs/survival-diagnosis/spec.md

연차 k(1·2·3)마다 "k−1년을 버틴 매장이 k년째도 버틸 확률"을 로지스틱으로 따로 학습하고, 곱해서
12·24·36개월 생존확률을 낸다. 곱이라 12 ≥ 24 ≥ 36개월 순서가 뒤집히지 않는다.

- 자료: 2022–2025년 개업만 쓴다(2021년 이전은 코로나 폐업이 많아 제외, 2026-11-25 결정).
- 피처: 업종(원-핫), log1p(면적), 자치구(원-핫, 넓은 범위의 위치), 자리 이력 2개의 log1p.
  자치구는 보강 시험에서 36개월 구별 보정이 업종 KM보다 낫지 않은 것을 본 뒤 추가했다(사후 후보).
  자리 이력은 좌표 반경 안에서 개업일 직전
  창 안에 인허가된 외식 매장 수와 그중 개업일 전에 폐업한 수다(`features.window_counts`).
  반경·창은 모델 파일(`history_spec`)에 담겨 서버가 같은 값으로 센다. 창이 2022년 앞으로 나가는
  매장은 학습에서 뺀다(12개월 창이면 2023년 개업부터).
- 연차 k의 학습 행: 연초까지 영업 중이고 관측이 그 해 끝까지 닿는 매장. 폐업만 남기면 폐업 쪽으로
  치우친다(SCRUM-270).
- 후보와 교체 기준은 결과를 보기 전에 정했다(2026-12-03 사용자 승인): 개발 검증(동 분리 5겹,
  2022–23년 → 2024년)의 모든 단계에서 업종 Kaplan-Meier 대비 Brier 5% 이상 개선과 보정 유지.
  연차별 계수 후보는 공통 계수 후보가 1년 보정을 넘지 못한 것을 본 뒤에 추가했다. 3년은 동 분리만
  가능하다. 2025년 시험은 고정한 후보 하나를 12개월로만 한다(시험 데이터 세 번째 사용).
- 범위: 학습 매장을 다시 뽑아 다시 학습한 95% 부트스트랩. 요인: 1년차 계수의 기여(인과 아님).

    # 내장 가짜 샘플 (스모크 테스트)
    uv run python -m ai_core.survival.hazard
    # 개발 검증, 그 뒤 같은 폴더에 2025년 시험 한 번
    uv run python -m ai_core.survival.hazard evaluate --labels <csv> --out <폴더>
    uv run python -m ai_core.survival.hazard evaluate --labels <csv> --out <폴더> --final
    uv run python -m ai_core.survival.hazard train --labels <csv> --out <폴더> \\
        --evaluation <폴더>/hazard_final_report.json
"""

import argparse
import json
import os
import sys
import tempfile
from dataclasses import dataclass, replace
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.model_selection import GroupKFold

from ai_core.survival import evaluate
from ai_core.survival.baseline import (
    INTERVAL_LEVEL,
    METRICS_FILENAME,
    MODEL_FILENAME,
    KaplanMeierBaseline,
    baseline_report,
    fit_baseline,
    kaplan_meier,
)
from ai_core.survival.contract import (
    CATEGORY_IDS,
    HORIZON_MONTHS,
    Factor,
    SurvivalQuery,
    SurvivalResult,
    WindowHistory,
)
from ai_core.survival.features import DATA_START, HistorySpec, _xy, window_counts
from ai_core.survival.model import Coefficients, _fit, _sigmoid

YEARS = (1, 2, 3)
YEAR_DAYS = 365
HORIZON_DAYS = {12 * k: YEAR_DAYS * k for k in YEARS}
SEED = evaluate.SEED
FOLDS = 5
BOOTSTRAP_ROUNDS = 1000
EVAL_BOOTSTRAP_ROUNDS = 1000
MIN_BRIER_IMPROVEMENT = evaluate.MIN_BRIER_IMPROVEMENT
CALIBRATION_TOLERANCE = evaluate.CALIBRATION_TOLERANCE
DEV_LAST_YEAR = 2024
FINAL_YEAR = 2025
COMMON_TEST_START = pd.Timestamp("2023-01-01")  # 6·12개월 창 모두 이력이 온전한 첫 개업
COHORT_TRAIN_LAST, COHORT_TEST_YEAR = 2023, 2024
DEV_REPORT = "hazard_dev_report.json"
FINAL_REPORT = "hazard_final_report.json"
SERVICE_METHOD = "logistic"
TEST_USE = (
    "2025년 시험 데이터 다섯 번째 사용(11-30 SCRUM-119, 12-02 SCRUM-278, "
    "12-03 SCRUM-279 yearwise_10m_12, 12-03 SCRUM-279 yearwise_10m_12_gu, "
    "12-04 SCRUM-279 몰 팝업 자리 제외 라벨로 같은 후보 재학습)"
)
# 라벨 규칙 표시. p2 = 확정 팝업에 몰 팝업 자리를 더한 라벨(2026-12-04).
# 같은 원천 날짜로 다시 학습해도 운영 `model_versions`의 이름이 겹치지 않게 한다.
LABEL_RULE = "p2"

# 2026-12-03 보강 시험에서 36개월 자치구 보정 미달을 본 뒤 사용자 지시로 추가·고정한 후보
SELECTED = "yearwise_10m_12_gu"
# 이름 → (종류, 이력 셈). current = 12개월 로지스틱 + 24·36개월 업종 KM(지금 서비스 구조)
# yearwise_gu = 연차별 로지스틱 + 자치구 원-핫(넓은 범위의 위치)
CANDIDATES = {
    "current_2m_12": ("current", HistorySpec(2.0, 12)),
    "pooled_2m_6": ("pooled", HistorySpec(2.0, 6)),
    "pooled_2m_12": ("pooled", HistorySpec(2.0, 12)),
    "pooled_10m_6": ("pooled", HistorySpec(10.0, 6)),
    "pooled_10m_12": ("pooled", HistorySpec(10.0, 12)),
    "yearwise_2m_12": ("yearwise", HistorySpec(2.0, 12)),
    "yearwise_10m_12": ("yearwise", HistorySpec(10.0, 12)),
    "yearwise_10m_12_gu": ("yearwise_gu", HistorySpec(10.0, 12)),
}
# 서울 25개 자치구(행정동 코드 앞 5자리). 고정 목록이라 데이터에 따라 열이 바뀌지 않는다
SEOUL_GU = (
    "11110", "11140", "11170", "11200", "11215", "11230", "11260", "11290", "11305",
    "11320", "11350", "11380", "11410", "11440", "11470", "11500", "11530", "11545",
    "11560", "11590", "11620", "11650", "11680", "11710", "11740",
)  # fmt: skip
GU_COLUMNS = tuple(f"gu_{g}" for g in SEOUL_GU)
HISTORY = CANDIDATES[SELECTED][1]
REGION = CANDIDATES[SELECTED][0] == "yearwise_gu"

# 라벨의 제외 사유 중 이력으로 셀 매장이 아닌 것
POOL_EXCLUSIONS = ("not_target", "missing_licensed_on", "date_inverted", "missing_coordinates")
# 모델 표본: 12개월 표본 조건 중 관측 길이만 연차마다 따로 본다
SAMPLE_REASONS = (None, "not_observed_12m")
HISTORY_COLUMNS = ("spot_open_window", "spot_close_window")
FACTOR_GROUPS = {
    "매장 면적": ("log_area",),
    "같은 자리의 개업·폐업 이력": ("log_open", "log_close"),
    "자치구": GU_COLUMNS,
}
LABEL_USED = (
    "source", "management_no", "category_id", "licensed_on", "closed_on", "obs_end",
    "cohort_year", "duration_days", "event", "dong_code", "lat", "lon", "area_sqm",
    "popup_confirmed", "m12_exclude_reason",
)  # fmt: skip


# ---------- 자료 ----------
def read_labels(path: Path) -> pd.DataFrame:
    return pd.read_csv(path, encoding="utf-8-sig", dtype={"management_no": str, "dong_code": str})


def prepare(labels: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """라벨에서 (이력으로 셀 매장, 모델 표본)을 만든다. 둘 다 2022년 이후 인허가만."""
    missing = sorted(set(LABEL_USED) - set(labels.columns))
    if missing:
        raise ValueError(f"라벨에 필요한 열이 없습니다: {missing}")
    d = labels[list(LABEL_USED)].copy()
    for column in ("licensed_on", "closed_on", "obs_end"):
        d[column] = pd.to_datetime(d[column])
    reason = d["m12_exclude_reason"].astype("object").where(d["m12_exclude_reason"].notna(), None)
    start = pd.Timestamp(DATA_START)
    in_period = d["licensed_on"] >= start
    pool = d[in_period & ~reason.isin(POOL_EXCLUSIONS) & d["lat"].notna() & d["lon"].notna()]
    pool = pool.rename(columns={"licensed_on": "lic", "closed_on": "clo"})[
        ["lic", "clo", "lat", "lon"]
    ].reset_index(drop=True)
    rows = d[in_period & reason.isin(SAMPLE_REASONS) & d["category_id"].notna()]
    unknown = sorted(set(rows["category_id"]) - set(CATEGORY_IDS))
    if unknown:
        raise ValueError(f"지원하지 않는 업종이 있습니다: {unknown}")
    return pool, rows.reset_index(drop=True)


def add_history(pool: pd.DataFrame, rows: pd.DataFrame, spec: HistorySpec) -> pd.DataFrame:
    """매장마다 개업일 기준 자리 이력 2개를 붙인다. 추론(`location_history`)과 같은 셈이다."""
    opened, closed = window_counts(
        pool, _xy(rows), rows["licensed_on"].to_numpy(dtype="datetime64[D]"), spec
    )
    return rows.assign(spot_open_window=opened, spot_close_window=closed)


def eligible(rows: pd.DataFrame, spec: HistorySpec) -> pd.DataFrame:
    """창 전체가 2022년 이후인 매장만. 창이 잘린 매장은 이력이 작게 세어진다."""
    first = pd.Timestamp(DATA_START) + pd.DateOffset(months=spec.window_months)
    return rows[rows["licensed_on"] >= first]


def gu_of(dong_code) -> str | None:
    """행정동 코드 → 서울 자치구 코드. 모르면 None."""
    if dong_code is None or pd.isna(dong_code):
        return None
    gu = str(dong_code)[:5]
    return gu if gu in SEOUL_GU else None


def design(rows: pd.DataFrame, with_year: bool = False, region: bool = False) -> pd.DataFrame:
    """업종(원-핫), log1p(면적·이력 2개), `region`이면 자치구(원-핫). 결측은 채우지 않고 멈춘다.

    자치구를 모르는 학습 행은 구 열이 모두 0이다. 추론은 구를 모르면 기준선으로 돌아간다.
    """
    values = rows[["area_sqm", *HISTORY_COLUMNS]].astype(float)
    if values.isna().any().any() or (values["area_sqm"] <= 0).any():
        raise ValueError("면적·자리 이력에 빈 값이나 0 이하 면적이 있습니다")
    columns = {
        "log_area": np.log1p(values["area_sqm"]),
        "log_open": np.log1p(values["spot_open_window"]),
        "log_close": np.log1p(values["spot_close_window"]),
    }
    for c in CATEGORY_IDS:
        columns[f"cat_{c}"] = (rows["category_id"] == c).astype(float)
    if region:
        gu = rows["dong_code"].map(gu_of)
        for g, column in zip(SEOUL_GU, GU_COLUMNS, strict=True):
            columns[column] = (gu == g).astype(float)
    if with_year:
        for k in YEARS[1:]:
            columns[f"year_{k}"] = (rows["k"] == k).astype(float)
    return pd.DataFrame(columns, index=rows.index)


def person_years(rows: pd.DataFrame) -> pd.DataFrame:
    """연차 k마다 학습 행. `survived`=그 해를 버팀(1)·그 해에 폐업(0)."""
    duration = rows["duration_days"].to_numpy(float)
    event = rows["event"].to_numpy(bool)
    parts = []
    for k in YEARS:
        start, end = YEAR_DAYS * (k - 1), YEAR_DAYS * k
        at_risk = duration > start
        known = (rows["licensed_on"] + pd.Timedelta(days=end) <= rows["obs_end"]).to_numpy()
        keep = at_risk & known
        part = rows[keep].copy()
        part["k"] = k
        part["survived"] = (~(event & (duration <= end)))[keep].astype(int)
        parts.append(part)
    return pd.concat(parts, ignore_index=True)


def truth(rows: pd.DataFrame, month: int) -> tuple[np.ndarray, np.ndarray]:
    """그 기간을 끝까지 관측한 매장(마스크)과 생존 여부(0·1)."""
    days = HORIZON_DAYS[month]
    known = (rows["licensed_on"] + pd.Timedelta(days=days) <= rows["obs_end"]).to_numpy()
    duration, event = rows["duration_days"].to_numpy(float), rows["event"].to_numpy(bool)
    return known, (~(event & (duration <= days))).astype(int)


# ---------- 학습과 예측 ----------
def fit_yearwise(rows: pd.DataFrame, region: bool = False) -> dict[int, Coefficients]:
    py = person_years(rows)
    out = {}
    for k in YEARS:
        part = py[py["k"] == k]
        if part["survived"].nunique() < 2:
            raise ValueError(f"{k}년차 학습 행에 생존·폐업이 모두 있어야 합니다")
        out[k] = _fit(design(part, region=region).to_numpy(), part["survived"].to_numpy(int))
    return out


def predict_yearwise(
    coefs: dict[int, Coefficients], rows: pd.DataFrame, region: bool = False
) -> dict[int, np.ndarray]:
    x = design(rows, region=region).to_numpy()
    survival, out = np.ones(len(rows)), {}
    for k in YEARS:
        survival = survival * _sigmoid(coefs[k].intercept + x @ coefs[k].weights)
        out[12 * k] = survival.copy()
    return out


def predict_pooled(train: pd.DataFrame, test: pd.DataFrame) -> dict[int, np.ndarray]:
    """연차 더미만 다르고 피처 계수는 세 해가 같은 로지스틱(공통 계수 후보)."""
    py = person_years(train)
    coef = _fit(design(py, with_year=True).to_numpy(), py["survived"].to_numpy(int))
    survival, out = np.ones(len(test)), {}
    for k in YEARS:
        x = design(test.assign(k=k), with_year=True).to_numpy()
        survival = survival * _sigmoid(coef.intercept + x @ coef.weights)
        out[12 * k] = survival.copy()
    return out


def predict_km(train: pd.DataFrame, test: pd.DataFrame) -> dict[int, np.ndarray]:
    curves = {
        c: kaplan_meier(g["duration_days"].to_numpy(), g["event"].to_numpy())
        for c, g in train.groupby("category_id")
    }
    out = {}
    for i, month in enumerate(HORIZON_MONTHS):
        values = test["category_id"].map({c: v.estimates[i].survival for c, v in curves.items()})
        if values.isna().any():
            raise ValueError("기준선 학습에 없는 업종이 평가 데이터에 있습니다")
        out[month] = values.to_numpy(float)
    return out


def predict_candidate(name: str, train, test, km) -> dict[int, np.ndarray]:
    kind, spec = CANDIDATES[name]
    train = eligible(train, spec)
    if kind == "pooled":
        return predict_pooled(train, test)
    region = kind == "yearwise_gu"
    predicted = predict_yearwise(fit_yearwise(train, region), test, region)
    if kind == "current":
        return {12: predicted[12], 24: km[24], 36: km[36]}
    return predicted


def _with_all_history(pool, rows) -> pd.DataFrame:
    """후보마다 다른 셈의 이력을 열 이름으로 구분해 붙인다."""
    out = rows.copy()
    for spec in {spec for _, spec in CANDIDATES.values()}:
        got = add_history(pool, rows, spec)
        for column in HISTORY_COLUMNS:
            out[f"{column}@{_key(spec)}"] = got[column].to_numpy()
    return out


def _key(spec: HistorySpec) -> str:
    return f"{spec.radius_m:g}m_{spec.window_months}"


def _view(rows: pd.DataFrame, spec: HistorySpec) -> pd.DataFrame:
    """후보의 셈으로 이력 열을 바꿔 끼운 표."""
    return rows.assign(**{c: rows[f"{c}@{_key(spec)}"] for c in HISTORY_COLUMNS})


def predict_all(train: pd.DataFrame, test: pd.DataFrame, names) -> dict:
    km = predict_km(train, test)
    out = {"km": km}
    for name in names:
        spec = CANDIDATES[name][1]
        out[name] = predict_candidate(name, _view(train, spec), _view(test, spec), km)
    return out


# ---------- 지표 ----------
def score(survived: np.ndarray, predicted: np.ndarray, base: np.ndarray) -> dict:
    result = evaluate.metrics(survived, predicted)
    base_brier = float(((base - survived) ** 2).mean())
    base_cal = evaluate.calibration(survived, base)
    improvement = 1 - result["brier"] / base_brier
    kept = all(
        result["calibration"][k] <= base_cal[k] + CALIBRATION_TOLERANCE for k in ("mean_gap", "ece")
    )
    rng = np.random.default_rng(SEED)
    e_model, e_base = (predicted - survived) ** 2, (base - survived) ** 2
    boots = []
    for _ in range(EVAL_BOOTSTRAP_ROUNDS):
        i = rng.integers(0, len(survived), len(survived))
        boots.append(1 - e_model[i].mean() / e_base[i].mean())
    return result | {
        "brier_improvement": float(improvement),
        "brier_improvement_95ci": [float(v) for v in np.quantile(boots, [0.025, 0.975])],
        "calibration_maintained": bool(kept),
        "passes": bool(improvement >= MIN_BRIER_IMPROVEMENT and kept),
    }


def stage_report(test: pd.DataFrame, predictions: dict, months) -> dict:
    out = {}
    for month in months:
        known, survived = truth(test, month)
        y, base = survived[known], predictions["km"][month][known]
        out[str(month)] = {
            "n": int(known.sum()),
            "closed": int((y == 0).sum()),
            "baseline": {
                "brier": float(((base - y) ** 2).mean()),
                "calibration": evaluate.calibration(y, base),
            },
            "models": {
                name: score(y, p[month][known], base)
                for name, p in predictions.items()
                if name != "km"
            },
        }
    return out


# ---------- 단계 ----------
def dong_cv(rows: pd.DataFrame, names) -> dict:
    """같은 행정동이 학습과 평가에 함께 들어가지 않게 나눈다. 평가는 2023년 이후 개업."""
    groups = rows["dong_code"].astype("string").fillna("unknown")
    predictions = {
        n: {m: np.full(len(rows), np.nan) for m in HORIZON_MONTHS} for n in ["km", *names]
    }
    for train_i, test_i in GroupKFold(n_splits=FOLDS).split(rows, groups=groups):
        got = predict_all(rows.iloc[train_i], rows.iloc[test_i], names)
        for n, by_month in got.items():
            for m, values in by_month.items():
                predictions[n][m][test_i] = values
    test = (rows["licensed_on"] >= COMMON_TEST_START).to_numpy()
    sub = {n: {m: v[test] for m, v in d.items()} for n, d in predictions.items()}
    report = stage_report(rows[test], sub, HORIZON_MONTHS)
    cur = sub.get("current_2m_12")
    if cur is not None:
        report["current_12_below_24"] = int((cur[12] < cur[24]).sum())
    return report


def cohort_order(rows: pd.DataFrame, names) -> dict:
    """2022–23년 개업으로 학습하고 2024년 개업으로 평가(36개월은 관측이 모자라 뺀다)."""
    train = rows[rows["cohort_year"] <= COHORT_TRAIN_LAST]
    test = rows[rows["cohort_year"] == COHORT_TEST_YEAR]
    return stage_report(test, predict_all(train, test, names), (12, 24))


def run_dev(labels: pd.DataFrame) -> dict:
    pool, rows = prepare(labels)
    rows = rows[rows["cohort_year"] <= DEV_LAST_YEAR]  # 시험 연도는 보지 않는다
    rows = _with_all_history(pool, rows)
    names = list(CANDIDATES)
    stages = {"dong_cv": dong_cv(rows, names), "cohort_order": cohort_order(rows, names)}
    return {
        "stages": stages,
        "rows": len(rows),
        "selected": SELECTED,
        "selected_passes_dev": all(
            stage[m]["models"][SELECTED]["passes"]
            for stage in stages.values()
            for m in stage
            if m.isdigit()
        ),
    }


def run_final(labels: pd.DataFrame) -> dict:
    """고정한 후보 하나를 2022–24년 개업으로 학습해 2025년 개업 12개월로 시험한다."""
    pool, rows = prepare(labels)
    rows = add_history(pool, rows, HISTORY)
    train = eligible(rows[rows["cohort_year"] <= DEV_LAST_YEAR], HISTORY)
    test = rows[rows["cohort_year"] == FINAL_YEAR]
    km = predict_km(rows[rows["cohort_year"] <= DEV_LAST_YEAR], test)
    predicted = predict_yearwise(fit_yearwise(train, REGION), test, REGION)
    stage = stage_report(test, {"km": km, SELECTED: predicted}, (12,))
    return {"train_n": len(train), "test_year": FINAL_YEAR, "stage": stage}


def config() -> dict:
    return {
        "data_start": DATA_START.isoformat(),
        "years": list(YEARS),
        "year_days": YEAR_DAYS,
        "seed": SEED,
        "folds": FOLDS,
        "logistic": evaluate.LOGISTIC_PARAMS,
        "min_brier_improvement": MIN_BRIER_IMPROVEMENT,
        "calibration_tolerance": CALIBRATION_TOLERANCE,
        "common_test_start": str(COMMON_TEST_START.date()),
        "cohort_order": [COHORT_TRAIN_LAST, COHORT_TEST_YEAR],
        "candidates": {
            n: {"kind": k, "radius_m": s.radius_m, "window_months": s.window_months}
            for n, (k, s) in CANDIDATES.items()
        },
        "selected": SELECTED,
        "seoul_gu": list(SEOUL_GU),
        "transform": "면적·이력은 log1p, 업종은 원-핫, 로지스틱은 표준화 후 원래 눈금 계수",
    }


# ---------- 서비스 모델 ----------
@dataclass(frozen=True)
class HazardSurvivalModel:
    """`contract.SurvivalModel` 구현. 연차별 계수와 업종 곡선만 담고 매장 자료는 담지 않는다."""

    version: str
    baseline: KaplanMeierBaseline
    history_spec: HistorySpec
    columns: tuple[str, ...]
    means: np.ndarray  # 1년차 학습 평균. 요인 기여의 기준점
    coefficients: tuple[Coefficients, ...]  # 연차 순서
    boot_intercepts: np.ndarray  # (반복 수, 연차 수)
    boot_weights: np.ndarray  # (반복 수, 연차 수, 열 수)
    train_n: int  # 학습 매장 수
    train_rows: tuple[int, ...]  # 연차별 학습 행 수
    region: bool = False  # 자치구 원-핫을 쓰는지

    def _design(self, query: SurvivalQuery) -> np.ndarray:
        history = query.location_history
        row = {
            "category_id": query.category_id,
            "area_sqm": query.area_sqm,
            "spot_open_window": history.spot_open_window,
            "spot_close_window": history.spot_close_window,
            "dong_code": query.dong_code,
        }
        frame = design(pd.DataFrame([row]), region=self.region)
        return frame[list(self.columns)].to_numpy()[0]

    def _factors(self, x: np.ndarray) -> tuple[Factor, ...]:
        contributions = self.coefficients[0].weights * (x - self.means)
        factors = []
        for name, columns in FACTOR_GROUPS.items():
            used = [self.columns.index(c) for c in columns if c in self.columns]
            if not used:
                continue
            total = round(float(sum(contributions[i] for i in used)), 4)
            if total:
                direction = "positive" if total > 0 else "risk"
                factors.append(Factor(name=name, direction=direction, contribution=abs(total)))
        return tuple(sorted(factors, key=lambda f: f.contribution, reverse=True))

    def predict_survival(self, query: SurvivalQuery) -> SurvivalResult:
        base = self.baseline.predict_survival(query)
        if not base.available:
            return base
        if query.area_sqm is None or not isinstance(query.location_history, WindowHistory):
            return replace(base, model_version=self.version)
        if self.region and gu_of(query.dong_code) is None:
            return replace(base, model_version=self.version)

        x = self._design(query)
        yearly = np.array([_sigmoid(c.intercept + c.weights @ x) for c in self.coefficients])
        survival = np.cumprod(yearly)
        boot = np.cumprod(
            _sigmoid(self.boot_intercepts + np.einsum("rkc,c->rk", self.boot_weights, x)), axis=1
        )
        tail = (1 - INTERVAL_LEVEL) / 2
        lower, upper = np.quantile(boot, [tail, 1 - tail], axis=0)
        points = []
        for i, point in enumerate(base.points):
            p = float(survival[i])
            points.append(
                replace(
                    point,
                    method=SERVICE_METHOD,
                    scope="location_category",
                    probability=round(p, 4),
                    # 백분위 범위는 드물게 점 추정을 벗어날 수 있어 점 추정을 포함하게 넓힌다.
                    lower=round(min(float(lower[i]), p), 4),
                    upper=round(max(float(upper[i]), p), 4),
                )
            )
        return replace(
            base, model_version=self.version, points=tuple(points), factors=self._factors(x)
        )


def training_rows(labels: pd.DataFrame) -> pd.DataFrame:
    """서비스 모델의 학습 매장: 2025년 시험과 같은 구성(2022–24년 개업, 창이 온전한 매장)."""
    pool, rows = prepare(labels)
    rows = add_history(pool, rows, HISTORY)
    rows = eligible(rows[rows["cohort_year"] <= DEV_LAST_YEAR], HISTORY)
    if rows.empty:
        raise ValueError("학습 매장이 없습니다")
    return rows


def fit_model(
    labels: pd.DataFrame,
    baseline: KaplanMeierBaseline,
    version: str | None = None,
    rounds: int = BOOTSTRAP_ROUNDS,
) -> HazardSurvivalModel:
    rows = training_rows(labels).reset_index(drop=True)
    coefs = fit_yearwise(rows, REGION)
    first = person_years(rows)
    first = first[first["k"] == 1]
    columns = tuple(design(first, region=REGION).columns)
    rng = np.random.default_rng(SEED)
    boot_intercepts, boot_weights = [], []
    for _ in range(rounds):
        sample = rows.iloc[rng.integers(0, len(rows), len(rows))]
        c = fit_yearwise(sample, REGION)
        boot_intercepts.append([c[k].intercept for k in YEARS])
        boot_weights.append([c[k].weights for k in YEARS])
    py = person_years(rows)
    return HazardSurvivalModel(
        version=version
        or f"hazard-{_key(HISTORY)}{'-gu' if REGION else ''}-{LABEL_RULE}"
        f"-{baseline.data_as_of:%Y%m%d}",
        baseline=baseline,
        history_spec=HISTORY,
        columns=columns,
        means=design(first, region=REGION).to_numpy().mean(axis=0),
        coefficients=tuple(coefs[k] for k in YEARS),
        boot_intercepts=np.array(boot_intercepts),
        boot_weights=np.array(boot_weights),
        train_n=len(rows),
        train_rows=tuple(int((py["k"] == k).sum()) for k in YEARS),
        region=REGION,
    )


def model_report(model: HazardSurvivalModel, labels: pd.DataFrame) -> dict:
    """실험 기록과 등록 대조에 쓰는 값. 성능 지표는 평가 보고서의 것이다."""
    return {
        "model_version": model.version,
        "method": SERVICE_METHOD,
        "history_spec": {
            "radius_m": model.history_spec.radius_m,
            "window_months": model.history_spec.window_months,
        },
        "train_n": model.train_n,
        "train_rows": list(model.train_rows),
        "region": model.region,
        "logistic": evaluate.LOGISTIC_PARAMS,
        "bootstrap_rounds": len(model.boot_intercepts),
        "coefficients": [
            {
                "intercept": c.intercept,
                "weights": dict(zip(model.columns, c.weights.tolist(), strict=True)),
            }
            for c in model.coefficients
        ],
        "baseline": baseline_report(model.baseline, labels),
    }


# ---------- 가짜 샘플 ----------
def sample_labels(rows_per_year: int = 1500, seed: int = SEED) -> pd.DataFrame:
    """스모크 테스트용 가짜 라벨. 실제 생존율이 아니다."""
    rng = np.random.default_rng(seed)
    years = np.repeat(np.arange(2022, 2026), rows_per_year)
    n = len(years)
    licensed = pd.to_datetime([f"{y}-01-01" for y in years]) + pd.to_timedelta(
        rng.integers(0, 365, n), unit="D"
    )
    obs_end = pd.Timestamp("2026-11-06")
    area = rng.uniform(10, 200, n)
    lat = 37.55 + rng.normal(0, 0.003, n)
    lon = 126.98 + rng.normal(0, 0.003, n)
    hazard = 1 / (1500 + 6 * area)
    close_days = rng.exponential(1 / hazard).astype(int) + 1
    observed = (obs_end - licensed).days.to_numpy()
    event = close_days <= observed
    duration = np.minimum(close_days, observed)
    closed_on = pd.Series(licensed + pd.to_timedelta(close_days, unit="D")).where(event)
    return pd.DataFrame(
        {
            "source": "general",
            "management_no": [f"S{i:06d}" for i in range(n)],
            "category_id": rng.choice(CATEGORY_IDS, n),
            "licensed_on": licensed.strftime("%Y-%m-%d"),
            "closed_on": closed_on.dt.strftime("%Y-%m-%d"),
            "obs_end": obs_end.strftime("%Y-%m-%d"),
            "cohort_year": years,
            "duration_days": duration,
            "event": event,
            "dong_code": rng.choice(
                [f"{gu}{i:03d}" for gu in ("11110", "11680") for i in range(20)], n
            ),
            "lat": lat,
            "lon": lon,
            "area_sqm": area,
            "popup_confirmed": False,
            "m12_exclude_reason": np.where(observed < 365, "not_observed_12m", None),
            "km_sample": True,
        }
    )


# ---------- 실행 ----------
def _write(path: Path, report: dict) -> None:
    path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")


def evaluate_command(labels_path: Path | None, out: Path, final: bool) -> dict:
    from ai_core.survival import hazard

    labels = hazard.read_labels(labels_path) if labels_path else hazard.sample_labels()
    data_sha256 = evaluate._sha256(labels_path) if labels_path else "sample"
    dev_path, final_path = out / DEV_REPORT, out / FINAL_REPORT
    if not final:
        if dev_path.exists():
            raise SystemExit(f"{dev_path}가 이미 있습니다. 덮어쓰지 않으니 새 폴더를 주세요")
        report = {"config": config(), "data_sha256": data_sha256, **hazard.run_dev(labels)}
        out.mkdir(parents=True, exist_ok=True)
        _write(dev_path, report)
        return report
    # 2025년 시험: 같은 폴더의 개발 검증이 같은 데이터·설정이고 후보가 통과했을 때 한 번만
    if final_path.exists():
        raise SystemExit("2025년 시험 보고서가 이미 있습니다. 시험은 한 번만 합니다")
    if not dev_path.exists():
        raise SystemExit("같은 폴더에 개발 검증 보고서가 없습니다. 먼저 evaluate를 실행하세요")
    dev = json.loads(dev_path.read_text(encoding="utf-8"))
    if dev["config"] != json.loads(json.dumps(config())) or dev["data_sha256"] != data_sha256:
        raise SystemExit("개발 검증 때와 데이터 또는 설정이 다릅니다")
    if not dev["selected_passes_dev"]:
        raise SystemExit(f"{SELECTED}이 개발 검증을 통과하지 못해 시험하지 않습니다")
    result = hazard.run_final(labels)
    chosen = result["stage"]["12"]["models"][SELECTED]
    report = {
        "config": config(),
        "data_sha256": data_sha256,
        "selected": SELECTED,
        "service_method": SERVICE_METHOD,
        "test_use": TEST_USE,
        **result,
        "final_passes": bool(chosen["passes"]),
        "replace_baseline": bool(chosen["passes"] and dev["selected_passes_dev"]),
    }
    _write(final_path, report)
    return report


def train_command(labels_path: Path | None, out: Path, evaluation: Path | None, skip: bool) -> int:
    from ai_core.survival import hazard

    targets = [out / MODEL_FILENAME, out / METRICS_FILENAME]
    if any(path.exists() for path in targets):
        raise SystemExit(f"{out}에 이미 결과가 있습니다. 덮어쓰지 않으니 다른 폴더를 주세요")
    if labels_path:
        labels = hazard.read_labels(labels_path)
        model = hazard.fit_model(labels, fit_baseline(labels))
    else:
        labels = hazard.sample_labels()
        baseline = fit_baseline(labels, version="km-baseline-sample")
        model = hazard.fit_model(labels, baseline, version="hazard-sample", rounds=10)
    report = hazard.model_report(model, labels)
    report["data_sha256"] = evaluate._sha256(labels_path) if labels_path else "sample"
    out.mkdir(parents=True, exist_ok=True)
    joblib.dump(model, targets[0])
    text = json.dumps(report, ensure_ascii=False, indent=2)
    targets[1].write_text(text, encoding="utf-8")
    print(text)
    if not labels_path:
        return 0
    from ai_core.survival.model import _register

    return _register(targets[0], targets[1], evaluation, skip)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m ai_core.survival.hazard", description=__doc__)
    commands = parser.add_subparsers(dest="command")
    ev = commands.add_parser("evaluate", help="개발 검증, --final이면 2025년 시험")
    ev.add_argument("--labels", type=Path, required=True)
    ev.add_argument("--out", type=Path, required=True)
    ev.add_argument("--final", action="store_true")
    tr = commands.add_parser("train", help="서비스 모델 학습·저장(평가 보고서가 있으면 등록)")
    tr.add_argument("--labels", type=Path, required=True)
    tr.add_argument("--out", type=Path, required=True)
    tr.add_argument("--evaluation", type=Path, help=FINAL_REPORT)
    tr.add_argument("--no-register", action="store_true")
    args = parser.parse_args(argv)

    if args.command == "evaluate":
        report = evaluate_command(args.labels, args.out, args.final)
        print(json.dumps(_summary(report), ensure_ascii=False, indent=2))
        return 0
    if args.command == "train":
        if args.evaluation and not args.evaluation.is_file():
            parser.error(f"평가 보고서가 없습니다: {args.evaluation}")
        return train_command(args.labels, args.out, args.evaluation, args.no_register)
    # 인자 없음: 가짜 샘플로 개발 검증과 학습을 끝까지 돌리고 임시 폴더를 지운다(CI 스모크)
    with tempfile.TemporaryDirectory() as scratch:
        report = evaluate_command(None, Path(scratch), final=False)
        print(json.dumps(_summary(report), ensure_ascii=False, indent=2))
        return train_command(None, Path(scratch) / "model", None, True)


def _summary(report: dict) -> dict:
    stages = report.get("stages") or {"final": report.get("stage", {})}
    return {
        stage_name: {
            month: {name: round(m["brier_improvement"], 4) for name, m in values["models"].items()}
            for month, values in stage.items()
            if month.isdigit()
        }
        for stage_name, stage in stages.items()
    }


if __name__ == "__main__":
    os.environ.setdefault("PYTHONHASHSEED", "0")
    sys.exit(main())
