"""생존 피처 (SCRUM-118). 기준: Notion 데이터 전처리 6장 "A09·A11 학습 데이터".

한 행 = 라벨(SCRUM-116)의 인허가 1건. `source` + `management_no`로 라벨과 붙인다.
기준일(`as_of`)은 그 매장의 인허가일이고, **기준일보다 앞선 자료만** 쓴다.
기준일 당일에 인허가·폐업된 매장도 쓰지 않는다(누수 방지, 스펙 R8).

- 기본 피처(12개월 로지스틱): 업종, 면적, 자리 이력 3개. 이름은 `contract.LocationHistory`와 같다.
  '자리'는 좌표가 2m 안인 곳이다. 비대상 업태만 빼고 미분류 외식 매장도 센다.
  - `spot_open_total`: 기준일 전에 그 자리에서 인허가된 수
  - `spot_open_1y`: 그중 기준일 전 1년 안에 인허가된 수
  - `spot_early_close`: 그중 인허가 후 12개월 안에 폐업했고, 그 폐업일도 기준일 전인 수
- 주소 기준 자리 피처(SCRUM-119 비교용, `addr_spot_*` 3개): 위와 같은 수를 '같은 주소'로 센다.
  주소는 116 라벨과 같은 규칙(도로명, 없으면 지번에서 공백만 뺀 값. 호실·층이 남는다)이다.
  인허가 좌표는 건물 단위라 2m 기준에서는 백화점·쇼핑몰의 모든 매장이 한 자리로 묶인다
  (2026-11-30 실제 데이터 확인: 매장의 94%가 다른 매장과 좌표가 같다).
- 비교용 피처(SCRUM-119 비교 실험): 100·300·500m 안 같은 업종(미분류 제외)
  - `same_cat_{r}m`: 기준일에 영업 중인 수(기준일 전 인허가, 기준일 전 폐업 아님)
  - `open_1y_{r}m`, `close_1y_{r}m`: 기준일 전 1년 안의 인허가·폐업 수
  - 100m 팝업 규칙은 표본 제외(2026-11-26 결정)에도 추론 분기(2026-11-30 결정)에도 쓰지 않는다.
    `open_1y_100m`은 비교용 피처다.
- 쓰지 않음: 현재 영업 상태, 재개업 의심 표시(뒤 인허가를 보고 정함), 동 통계, 매출, 월세.
- 좌표가 없으면 2m 자리·반경 피처는 비운다. 주소가 없으면 주소 기준 자리 피처를 비운다.
  미분류 업종이면 반경 피처만 비운다.

    # 내려받은 CSV로 피처와 보고서 만들기. --out은 새 폴더(기존 결과를 덮어쓰지 않는다)
    uv run python -m ai_core.survival.features --csv-dir <폴더> --geojson <경계> --out <새 폴더>
"""

import argparse
import json
import sys
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
from pyproj import Transformer
from sklearn.neighbors import KDTree

from ai_core.ingest.categories import EXCLUDED, classify_store
from ai_core.survival.contract import LocationHistory, WindowHistory
from ai_core.survival.labels import POPUP_LOOKBACK_DAYS, _address, build_labels

SPOT_RADIUS_M = 2.0
# 추론용 후보를 DB에서 넉넉히 고르는 반경. DB와 여기의 거리 계산이 조금 달라도 빠지지 않게 한다.
SPOT_CANDIDATE_RADIUS_M = 10.0
CANDIDATE_MARGIN_M = 5.0
# 생존 모델의 기반 자료는 2022년 이후만 쓴다(코로나 폐업 제외, 2026-11-25 결정).
DATA_START = date(2022, 1, 1)


@dataclass(frozen=True)
class HistorySpec:
    """모델이 쓰는 자리 이력의 셈. 모델 파일에 담겨 학습과 서버가 같은 값을 쓴다.

    `window_months`가 None이면 SCRUM-118의 전체 과거 셈(`LocationHistory`)이고,
    값이 있으면 SCRUM-279의 고정 창 셈(`WindowHistory`)이다.
    """

    radius_m: float
    window_months: int | None = None


# 반경 값이 없는 옛 모델 파일(SCRUM-120 로지스틱)의 셈
LEGACY_HISTORY = HistorySpec(radius_m=SPOT_RADIUS_M, window_months=None)


def candidate_radius(spec: HistorySpec) -> float:
    """DB에서 후보 매장을 읽을 반경. 일치 반경보다 넉넉히 넓다."""
    return max(SPOT_CANDIDATE_RADIUS_M, spec.radius_m + CANDIDATE_MARGIN_M)


def history_spec(model) -> HistorySpec:
    """모델이 쓰는 이력 셈. 값이 없는 모델(옛 로지스틱, 기준선)은 옛 셈이다."""
    return getattr(model, "history_spec", None) or LEGACY_HISTORY


# `location_history`에 넘기는 후보 매장의 열. 백엔드 `stores`에서 읽는다.
CANDIDATE_COLUMNS = (
    "source", "name", "source_type", "category_id", "licensed_on", "closed_on",
    "road_address", "lot_address", "lat", "lon",
)  # fmt: skip
RADII_M = (100, 300, 500)
LOOKBACK = np.timedelta64(POPUP_LOOKBACK_DAYS, "D")
POPUP_LIKE_MIN_OPEN_1Y_100M = 10  # 기획서 임시 규칙. 보고에만 쓴다
CHUNK = 4000

SPOT_COLUMNS = ["spot_open_total", "spot_open_1y", "spot_early_close"]
ADDR_SPOT_COLUMNS = [f"addr_{c}" for c in SPOT_COLUMNS]
RADIUS_COLUMNS = [f"{kind}_{r}m" for r in RADII_M for kind in ("same_cat", "open_1y", "close_1y")]
FEATURE_COLUMNS = [
    "source", "management_no", "as_of", "category_id", "area_sqm",
    *SPOT_COLUMNS, *ADDR_SPOT_COLUMNS, *RADIUS_COLUMNS,
]  # fmt: skip

# 서울 미터 좌표(UTM-K). 2m·100m 거리를 재려고 쓴다.
_TO_METERS = Transformer.from_crs("EPSG:4326", "EPSG:5179", always_xy=True)


def _days(values: pd.Series) -> np.ndarray:
    return pd.to_datetime(values).to_numpy(dtype="datetime64[D]")


def _xy(frame: pd.DataFrame) -> np.ndarray:
    x, y = _TO_METERS.transform(frame["lon"].to_numpy(float), frame["lat"].to_numpy(float))
    return np.column_stack([x, y])


def _pool(stores: pd.DataFrame) -> pd.DataFrame:
    """이력으로 셀 매장: 대상 업태, 인허가일 있음, 날짜 역전 아님. 연도는 자르지 않는다."""
    lic = pd.to_datetime(stores["licensed_on"])
    clo = pd.to_datetime(stores["closed_on"])
    keep = (stores["mapping_status"] != EXCLUDED) & lic.notna() & ~(clo.notna() & (clo < lic))
    pool = stores.loc[keep, ["category_id", "lat", "lon"]].copy()
    pool["addr"] = _address(stores.loc[keep])
    pool["lic"] = lic[keep]
    pool["clo"] = clo[keep]
    # 인허가 후 12개월 안 폐업이면 그 폐업일(라벨과 같은 `closed_on < 인허가일 + 12개월`)
    early = pool["clo"] < pool["lic"] + pd.DateOffset(months=12)
    pool["early_clo"] = pool["clo"].where(early)
    return pool.reset_index(drop=True)


def _count(
    tree: KDTree, pool: pd.DataFrame, q_xy: np.ndarray, q_asof: np.ndarray, radius: float
) -> dict[str, np.ndarray]:
    """질의점마다 반경 안 매장을 기준일 전 자료로만 센다."""
    lic, clo, early = _days(pool["lic"]), _days(pool["clo"]), _days(pool["early_clo"])
    n = len(q_xy)
    out = {
        k: np.zeros(n, dtype=np.int64) for k in ("open", "open_1y", "alive", "close_1y", "early")
    }
    for start in range(0, n, CHUNK):
        part = slice(start, min(start + CHUNK, n))
        ind = tree.query_radius(q_xy[part], r=radius)
        lens = np.fromiter((len(i) for i in ind), dtype=np.int64, count=len(ind))
        if lens.sum() == 0:
            continue
        flat = np.concatenate(ind)
        qi = np.repeat(np.arange(len(ind)), lens)
        asof = q_asof[part][qi]
        since = asof - LOOKBACK
        # NaT와의 비교는 모두 False라서 폐업일 없는 매장은 폐업으로 세지 않는다.
        prior = lic[flat] < asof
        closed_before = clo[flat] < asof
        masks = {
            "open": prior,
            "open_1y": prior & (lic[flat] >= since),
            "alive": prior & ~closed_before,
            "close_1y": closed_before & (clo[flat] >= since),
            "early": prior & (early[flat] < asof),
        }
        for key, mask in masks.items():
            out[key][part] = np.bincount(qi, weights=mask, minlength=len(ind)).astype(np.int64)
    return out


def _count_by_address(
    pool: pd.DataFrame, q_addr: pd.Series, q_asof: np.ndarray
) -> dict[str, np.ndarray]:
    """같은 주소의 매장을 기준일 전 자료로만 센다. 세는 규칙은 `_count`의 자리 이력과 같다."""
    n = len(q_addr)
    out = {k: np.zeros(n, dtype=np.int64) for k in ("open", "open_1y", "early")}
    p = pool.loc[pool["addr"] != "", ["addr", "lic", "early_clo"]]
    queries = pd.DataFrame({"q": np.arange(n), "addr": q_addr.to_numpy(), "asof": q_asof})
    for start in range(0, n, CHUNK * 5):
        pairs = queries.iloc[start : start + CHUNK * 5].merge(p, on="addr")
        if pairs.empty:
            continue
        asof = pairs["asof"].to_numpy(dtype="datetime64[D]")
        lic, early = _days(pairs["lic"]), _days(pairs["early_clo"])
        prior = lic < asof
        masks = {
            "open": prior,
            "open_1y": prior & (lic >= asof - LOOKBACK),
            "early": prior & (early < asof),
        }
        qi = pairs["q"].to_numpy()
        for key, mask in masks.items():
            out[key] += np.bincount(qi, weights=mask, minlength=n).astype(np.int64)
    return out


def window_pool(pool: pd.DataFrame) -> pd.DataFrame:
    """고정 창 셈에 쓸 매장: 좌표 있음, 2022년 이후 인허가."""
    keep = pool["lat"].notna() & pool["lon"].notna() & (pool["lic"] >= pd.Timestamp(DATA_START))
    return pool[keep].reset_index(drop=True)


def window_counts(
    pool: pd.DataFrame, q_xy: np.ndarray, q_asof: np.ndarray, spec: HistorySpec
) -> tuple[np.ndarray, np.ndarray]:
    """질의점마다 반경 안, 기준일 직전 창 안에 인허가된 수와 그중 기준일 전에 폐업한 수.

    `pool`은 `window_pool`을 거친 표다. 기준일 당일 인허가·폐업은 세지 않는다.
    """
    if spec.window_months is None:
        raise ValueError("고정 창이 없는 셈입니다")
    n = len(q_xy)
    opened, closed = np.zeros(n, dtype=np.int64), np.zeros(n, dtype=np.int64)
    if not len(pool) or not n:
        return opened, closed
    lic, clo = _days(pool["lic"]), _days(pool["clo"])
    asof = np.asarray(q_asof, dtype="datetime64[D]")
    start = (pd.to_datetime(asof) - pd.DateOffset(months=spec.window_months)).to_numpy(
        dtype="datetime64[D]"
    )
    tree = KDTree(_xy(pool))
    for begin in range(0, n, CHUNK):
        part = slice(begin, min(begin + CHUNK, n))
        ind = tree.query_radius(q_xy[part], r=spec.radius_m)
        lens = np.fromiter((len(i) for i in ind), dtype=np.int64, count=len(ind))
        if lens.sum() == 0:
            continue
        flat = np.concatenate(ind)
        qi = np.repeat(np.arange(len(ind)), lens)
        in_window = (lic[flat] < asof[part][qi]) & (lic[flat] >= start[part][qi])
        # NaT와의 비교는 False라서 폐업일 없는 매장은 폐업으로 세지 않는다.
        shut = in_window & (clo[flat] < asof[part][qi])
        opened[part] = np.bincount(qi, weights=in_window, minlength=len(ind)).astype(np.int64)
        closed[part] = np.bincount(qi, weights=shut, minlength=len(ind)).astype(np.int64)
    return opened, closed


def location_history(
    candidates: Sequence[Mapping],
    lat: float,
    lng: float,
    as_of: date,
    spec: HistorySpec = LEGACY_HISTORY,
) -> LocationHistory | WindowHistory:
    """추론 입력의 자리 이력. 학습과 같은 `_pool`과 셈(`_count` 또는 `window_counts`)을 쓴다.

    `candidates`는 `CANDIDATE_COLUMNS`를 가진 매장이고, 좌표에서 `candidate_radius(spec)` 안의
    매장을 빠짐없이 담아야 한다. 반경 판정과 기준일·비대상 제외는 여기서 한다.
    `stores` 테이블에는 비대상 표시가 없어 상호·원천·업태로 다시 분류한다.
    """
    stores = pd.DataFrame(list(candidates), columns=list(CANDIDATE_COLUMNS))
    stores["mapping_status"] = [
        classify_store(name, source, source_type).status
        for name, source, source_type in zip(
            stores["name"], stores["source"], stores["source_type"], strict=True
        )
    ]
    pool = _pool(stores)
    point = _xy(pd.DataFrame({"lat": [lat], "lon": [lng]}))
    day = np.array([as_of], dtype="datetime64[D]")
    if spec.window_months is not None:
        opened, closed = window_counts(window_pool(pool), point, day, spec)
        return WindowHistory(spot_open_window=int(opened[0]), spot_close_window=int(closed[0]))
    pool = pool[pool["lat"].notna() & pool["lon"].notna()].reset_index(drop=True)
    if pool.empty:
        return LocationHistory(spot_open_total=0, spot_open_1y=0, spot_early_close=0)
    counts = _count(KDTree(_xy(pool)), pool, point, day, spec.radius_m)
    return LocationHistory(
        spot_open_total=int(counts["open"][0]),
        spot_open_1y=int(counts["open_1y"][0]),
        spot_early_close=int(counts["early"][0]),
    )


def build_features(stores: pd.DataFrame, targets: pd.DataFrame) -> pd.DataFrame:
    """`stores`(연도를 자르지 않은 매장 표 전체)로 `targets`(라벨 행)의 피처를 만든다."""
    keys = ["source", "management_no"]
    if targets.duplicated(keys).any():
        raise ValueError("targets에 같은 source + management_no가 두 번 이상 있습니다")
    t = targets[keys].merge(
        stores[[*keys, "category_id", "area_sqm", "licensed_on", "lat", "lon"]]
        .assign(addr=_address(stores))
        .drop_duplicates(keys),
        on=keys,
        how="left",
    )
    t["as_of"] = pd.to_datetime(t["licensed_on"])
    asof = _days(t["as_of"])
    has_xy = t["lat"].notna() & t["lon"].notna() & t["as_of"].notna()
    for c in (*SPOT_COLUMNS, *ADDR_SPOT_COLUMNS, *RADIUS_COLUMNS):
        t[c] = pd.Series(pd.NA, index=t.index, dtype="Int64")

    all_pool = _pool(stores)
    has_addr = t["addr"].fillna("").ne("") & t["as_of"].notna()
    if has_addr.any() and len(all_pool):
        idx = np.flatnonzero(has_addr.to_numpy())
        got = _count_by_address(all_pool, t["addr"].iloc[idx], asof[idx])
        for col, key in zip(ADDR_SPOT_COLUMNS, ("open", "open_1y", "early"), strict=True):
            t.loc[t.index[idx], col] = got[key]

    pool = all_pool[all_pool["lat"].notna() & all_pool["lon"].notna()].reset_index(drop=True)
    if has_xy.any() and len(pool):
        idx = np.flatnonzero(has_xy.to_numpy())
        spot = _count(KDTree(_xy(pool)), pool, _xy(t.iloc[idx]), asof[idx], SPOT_RADIUS_M)
        for col, key in zip(SPOT_COLUMNS, ("open", "open_1y", "early"), strict=True):
            t.loc[t.index[idx], col] = spot[key]

    for category, g in pool.groupby("category_id"):
        q = has_xy & (t["category_id"] == category)
        if not q.any():
            continue
        idx = np.flatnonzero(q.to_numpy())
        tree, q_xy = KDTree(_xy(g)), _xy(t.iloc[idx])
        for r in RADII_M:
            got = _count(tree, g, q_xy, asof[idx], float(r))
            for kind, key in (
                ("same_cat", "alive"),
                ("open_1y", "open_1y"),
                ("close_1y", "close_1y"),
            ):
                t.loc[t.index[idx], f"{kind}_{r}m"] = got[key]
    return t[FEATURE_COLUMNS]


def feature_report(labels: pd.DataFrame, features: pd.DataFrame) -> dict:
    """12개월 표본 제외 사유별 건수, 피처 결측 건수, 표본의 피처 요약."""
    keys = ["source", "management_no"]
    merged = labels[[*keys, "m12_sample", "m12_exclude_reason"]].merge(features, on=keys)
    sample = merged[merged["m12_sample"]]
    excluded = merged["m12_exclude_reason"].value_counts().sort_index()
    return {
        "rows": len(merged),
        "m12_sample": len(sample),
        "m12_exclude_reason": {str(k): int(v) for k, v in excluded.items()},
        "missing": {
            "spot_features": int(merged["spot_open_total"].isna().sum()),
            "addr_spot_features": int(merged["addr_spot_open_total"].isna().sum()),
            "radius_features": int(merged["same_cat_100m"].isna().sum()),
            "m12_sample_spot_features": int(sample["spot_open_total"].isna().sum()),
            "m12_sample_addr_spot_features": int(sample["addr_spot_open_total"].isna().sum()),
            "m12_sample_radius_features": int(sample["same_cat_100m"].isna().sum()),
        },
        "m12_sample_summary": {
            c: {
                "mean": round(float(sample[c].astype(float).mean()), 3),
                "p50": float(sample[c].astype(float).quantile(0.5)),
                "p90": float(sample[c].astype(float).quantile(0.9)),
                "max": float(sample[c].astype(float).max()),
                "nonzero": int((sample[c].fillna(0) > 0).sum()),
            }
            for c in (*SPOT_COLUMNS, *ADDR_SPOT_COLUMNS, *RADIUS_COLUMNS)
            if len(sample)
        },
        "m12_sample_popup_like_100m": int(
            (sample["open_1y_100m"].fillna(0) >= POPUP_LIKE_MIN_OPEN_1Y_100M).sum()
        ),
    }


def main(argv: list[str] | None = None) -> int:
    from ai_core.ingest.boundaries import read_admdong
    from ai_core.ingest.coords import Boundaries, locate
    from ai_core.ingest.licenses import clean, iter_sources, read_csv_file

    parser = argparse.ArgumentParser(
        prog="python -m ai_core.survival.features", description=__doc__
    )
    parser.add_argument("--csv-dir", type=Path, required=True, help="인허가 3종 CSV 폴더")
    parser.add_argument("--geojson", type=Path, required=True, help="행정동 경계 GeoJSON")
    parser.add_argument("--out", type=Path, required=True, help="결과를 쓸 새 폴더")
    args = parser.parse_args(argv)
    if args.out.exists() and any(args.out.iterdir()):
        parser.error(
            f"{args.out}에 이미 파일이 있습니다. 기존 결과를 덮어쓰지 않으니 새 폴더를 주세요"
        )

    boundaries = Boundaries.from_frame(read_admdong(args.geojson))
    frames = []
    for source in iter_sources():
        result = clean(source, read_csv_file(args.csv_dir / source.file_name))
        frames.append(locate(result.stores, boundaries))
    stores = pd.concat(frames, ignore_index=True)
    labels = build_labels(stores)
    features = build_features(stores, labels)
    report = feature_report(labels, features)

    args.out.mkdir(parents=True, exist_ok=True)
    out = features.copy()
    out["as_of"] = out["as_of"].dt.strftime("%Y-%m-%d")
    out.to_csv(args.out / "survival_features.csv", index=False, encoding="utf-8-sig")
    text = json.dumps(report, ensure_ascii=False, indent=2)
    (args.out / "feature_report.json").write_text(text, encoding="utf-8")
    print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
