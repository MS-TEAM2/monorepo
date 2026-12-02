"""카카오 주소 검색 좌표와 인허가 좌표를 주소 표본으로 비교한다 (SCRUM-254).

12개월 표본(2023–2025년 개업)의 주소를 건물 번호까지 잘라 겹치지 않게 뽑고, 같은 매장의 두 좌표로
거리, 자리 이력 3개, 12개월 확률(`--model`을 줄 때)을 비교한다. 자리 이력은 학습 피처와 같게 센다.

카카오 응답은 파일에 쓰지 않는다. 좌표는 메모리에서만 쓰고 집계값만 출력하며 주소·상호·좌표·키는
출력하지 않는다. 데브톡 답변은 응답을 가공한 값만 보관하는 것도 저장으로 봤다
(https://devtalk.kakao.com/t/api/153137). 카카오에 묻지 않고 2026-12-02에 한 번 측정했고, 집계값을
기록해도 되는지는 확인하지 못했다(`specs/survival-diagnosis/handoff.md` 5장).
`--dry-run`은 호출하지 않고 표본 건수만 낸다.

    uv run python -m ai_core.ingest.kakao_check --csv-dir <인허가 폴더> --dry-run
    KAKAO_REST_API_KEY=... uv run python -m ai_core.ingest.kakao_check --csv-dir <인허가 폴더>
"""

import argparse
import http.client
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from datetime import date
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from pyproj import Geod
from sklearn.neighbors import KDTree

from ai_core.ingest.coords import locate
from ai_core.ingest.licenses import clean, iter_sources, read_csv_file
from ai_core.survival.contract import (
    CATEGORY_IDS,
    LocationHistory,
    SurvivalModel,
    SurvivalQuery,
)
from ai_core.survival.features import SPOT_COLUMNS, SPOT_RADIUS_M, _count, _pool, _xy
from ai_core.survival.labels import build_labels

SAMPLE_SIZE = 1000
SEED = 42
YEARS = (2023, 2025)
# 자리 이력의 기준일. 라벨의 가장 늦은 관측 종료일(11-25에 받은 파일)로, 실행일과 무관하게 고정한다.
AS_OF = date(2026, 11, 24)
KEY_ENV = "KAKAO_REST_API_KEY"
URL = "https://dapi.kakao.com/v2/local/search/address.json"
TIMEOUT_S = 10
_GEOD = Geod(ellps="WGS84")

# 주소에서 건물 번호(지번)까지만 남긴다. 뒤의 층·호수·건물 이름은 검색어에 넣지 않는다.
_END = r"(?=$|[\s,(])"
ROAD_PATTERN = rf"^(.*?(?:로|길)\s+(?:지하\s*)?\d+(?:-\d+)?){_END}"
LOT_PATTERN = rf"^(.*?(?:동|가|리|로)\s+(?:산\s*)?\d+(?:-\d+)?)(?:번지)?{_END}"

Geocode = Callable[[str], "tuple[float, float] | None"]  # 주소 → (위도, 경도)


def search_address(road: pd.Series, lot: pd.Series) -> pd.Series:
    """검색어로 쓸 주소. 도로명에서 만들 수 없으면 지번, 둘 다 안 되면 NA."""

    def cut(values: pd.Series, pattern: str) -> pd.Series:
        return values.astype("string").str.extract(pattern, expand=False)

    out = cut(road, ROAD_PATTERN).fillna(cut(lot, LOT_PATTERN))
    return out.str.replace(r"\s+", " ", regex=True).str.strip()


def build_sample(
    stores: pd.DataFrame, labels: pd.DataFrame, size: int = SAMPLE_SIZE, seed: int = SEED
) -> tuple[pd.DataFrame, dict]:
    """주소마다 매장 하나를 무작위로 남긴 뒤 `size`개를 뽑는다. 매장이 많은 주소도 한 번이다."""
    keys = ["source", "management_no"]
    target = labels[labels["m12_sample"] & labels["cohort_year"].between(*YEARS)]
    rows = target[[*keys, "category_id", "area_sqm", "lat", "lon"]].merge(
        stores[[*keys, "road_address", "lot_address"]].drop_duplicates(keys), on=keys
    )
    rows["query"] = search_address(rows["road_address"], rows["lot_address"])
    usable = rows[rows["query"].notna()]
    unique = usable.sample(frac=1, random_state=seed).drop_duplicates("query")
    sample = unique.head(size).reset_index(drop=True)
    counts = {
        "target_stores": len(rows),
        "no_search_address": len(rows) - len(usable),
        "unique_addresses": len(unique),
        "sample_size": len(sample),
    }
    return sample, counts


def kakao_geocode(key: str, opener: Callable = urllib.request.urlopen) -> Geocode:
    """카카오 주소 검색의 첫 결과 좌표. 화면에서 첫 후보를 고르는 것과 같다."""

    def geocode(query: str) -> tuple[float, float] | None:
        url = f"{URL}?{urllib.parse.urlencode({'query': query, 'size': 1})}"
        request = urllib.request.Request(url, headers={"Authorization": f"KakaoAK {key}"})
        try:
            with opener(request, timeout=TIMEOUT_S) as response:
                documents = json.load(response)["documents"]
            if not documents:
                return None
            return float(documents[0]["y"]), float(documents[0]["x"])
        # 원래 예외에는 주소가 든 URL이 있을 수 있어 잇지 않는다.
        except urllib.error.HTTPError as error:
            raise RuntimeError(f"카카오 호출 실패 (HTTP {error.code})") from None
        except (OSError, http.client.HTTPException, ValueError, LookupError, TypeError) as error:
            raise RuntimeError(f"카카오 호출 실패 ({type(error).__name__})") from None

    return geocode


def spot_counts(pool: pd.DataFrame, points: pd.DataFrame, as_of: date) -> pd.DataFrame:
    """`points`(lat, lon)마다 자리 이력 3개. `features.location_history`와 같은 셈이다."""
    days = np.full(len(points), np.datetime64(as_of, "D"))
    got = _count(KDTree(_xy(pool)), pool, _xy(points), days, SPOT_RADIUS_M)
    return pd.DataFrame(
        {c: got[k] for c, k in zip(SPOT_COLUMNS, ("open", "open_1y", "early"), strict=True)}
    )


def _pct(mask: np.ndarray) -> float | None:
    return round(float(mask.mean() * 100), 1) if len(mask) else None


def distance_summary(dist: np.ndarray) -> dict:
    if not len(dist):
        return {}
    return {
        "median_m": round(float(np.median(dist)), 2),
        "p90_m": round(float(np.percentile(dist, 90)), 2),
        "p95_m": round(float(np.percentile(dist, 95)), 2),
        "max_m": round(float(dist.max()), 2),
        **{f"within_{m}m_pct": _pct(dist <= m) for m in (2, 5, 10, 30)},
    }


def history_summary(license_: pd.DataFrame, kakao: pd.DataFrame) -> dict:
    """인허가 좌표로 센 이력과 카카오 좌표로 센 이력의 일치."""
    same = license_[SPOT_COLUMNS].to_numpy() == kakao[SPOT_COLUMNS].to_numpy()
    had = license_["spot_open_total"].to_numpy() > 0
    lost = had & (kakao["spot_open_total"].to_numpy() == 0)
    return {
        "all_three_equal_pct": _pct(same.all(axis=1)),
        "equal_pct": {c: _pct(same[:, i]) for i, c in enumerate(SPOT_COLUMNS)},
        "license_has_history": int(had.sum()),
        "lost_to_zero": int(lost.sum()),
        "lost_to_zero_pct": _pct(lost[had]),  # 분모는 인허가 좌표에 이력이 있는 표본
    }


def probability_12m(
    model: SurvivalModel,
    category_id: str,
    lat: float,
    lng: float,
    area_sqm: float,
    history: LocationHistory,
    as_of: date,
) -> float:
    query = SurvivalQuery(
        category_id=category_id,
        lat=lat,
        lng=lng,
        as_of=as_of,
        area_sqm=area_sqm,
        location_history=history,
    )
    points = model.predict_survival(query).points
    if not points or points[0].method != "logistic":
        raise ValueError(
            f"12개월 확률을 로지스틱으로 낼 수 없습니다(업종 {category_id}, 기준일 {as_of}). "
            "서비스 모델 파일과 기준일을 확인하세요"
        )
    return points[0].probability


def check_model(model: SurvivalModel, as_of: date = AS_OF) -> None:
    """카카오를 부른 뒤에 실패하지 않도록, 모든 업종에서 로지스틱 확률이 나오는지 먼저 본다."""
    history = LocationHistory(spot_open_total=0, spot_open_1y=0, spot_early_close=0)
    for category_id in CATEGORY_IDS:
        probability_12m(model, category_id, 37.5665, 126.978, 30.0, history, as_of)


def probability_summary(
    model: SurvivalModel,
    rows: pd.DataFrame,
    license_: pd.DataFrame,
    kakao: pd.DataFrame,
    as_of: date,
) -> dict:
    """같은 매장의 업종·면적에 두 이력을 넣었을 때 12개월 확률의 차이(%p)."""

    def predict(row, history: pd.Series) -> float:
        counts = LocationHistory(**{c: int(history[c]) for c in SPOT_COLUMNS})
        return probability_12m(
            model, row.category_id, row.lat, row.lon, float(row.area_sqm), counts, as_of
        )

    diffs = []
    for i, row in enumerate(rows.itertuples(index=False)):
        if 1 <= row.area_sqm <= 1000:  # 추론 계약의 면적 범위
            diffs.append(abs(predict(row, kakao.iloc[i]) - predict(row, license_.iloc[i])) * 100)
    d = np.asarray(diffs)
    if not len(d):
        return {"n": 0}
    return {
        "n": len(d),
        "median_pp": round(float(np.median(d)), 2),
        "p90_pp": round(float(np.percentile(d, 90)), 2),
        "max_pp": round(float(d.max()), 2),
        "within_1pp_pct": _pct(d <= 1),
    }


def compare(
    stores: pd.DataFrame,
    sample: pd.DataFrame,
    geocode: Geocode,
    as_of: date = AS_OF,
    model: SurvivalModel | None = None,
) -> dict:
    """표본을 조회해 집계만 돌려준다. 검색 결과가 없는 주소는 비율에서 빼고 건수를 센다."""
    found = [geocode(q) for q in sample["query"]]
    hit = np.array([f is not None for f in found], dtype=bool)
    report = {"found": int(hit.sum()), "not_found": int((~hit).sum())}
    if not hit.any():
        return report
    rows = sample[hit].reset_index(drop=True)
    other = pd.DataFrame([f for f in found if f is not None], columns=["lat", "lon"])
    _, _, dist = _GEOD.inv(
        rows["lon"].to_numpy(float), rows["lat"].to_numpy(float),
        other["lon"].to_numpy(float), other["lat"].to_numpy(float),
    )  # fmt: skip
    pool = _pool(stores)
    pool = pool[pool["lat"].notna() & pool["lon"].notna()].reset_index(drop=True)
    license_ = spot_counts(pool, rows, as_of)
    kakao = spot_counts(pool, other, as_of)
    report["distance"] = distance_summary(np.asarray(dist))
    report["history"] = history_summary(license_, kakao)
    if model is not None:
        report["probability_12m"] = probability_summary(model, rows, license_, kakao, as_of)
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m ai_core.ingest.kakao_check", description=__doc__
    )
    parser.add_argument("--csv-dir", type=Path, required=True, help="인허가 CSV 3종 폴더")
    parser.add_argument(
        "--model", type=Path, help="서비스 모델 survival.joblib. 직접 만든 파일만 넘긴다"
    )
    parser.add_argument("--dry-run", action="store_true", help="카카오를 부르지 않고 표본만 만든다")
    args = parser.parse_args(argv)
    key = os.environ.get(KEY_ENV, "").strip()
    if not args.dry_run and not key:
        parser.error(f"환경 변수 {KEY_ENV}가 필요합니다. 호출 없이 확인하려면 --dry-run")

    model = joblib.load(args.model) if args.model else None
    if model is not None:
        try:
            check_model(model)
        except ValueError as error:
            parser.error(str(error))
    stores = pd.concat(
        [
            locate(clean(src, read_csv_file(args.csv_dir / src.file_name)).stores, None)
            for src in iter_sources()
        ],
        ignore_index=True,
    )
    sample, counts = build_sample(stores, build_labels(stores))
    report = {"seed": SEED, "years": list(YEARS), "as_of": AS_OF.isoformat(), **counts}
    if not args.dry_run:
        try:
            report |= compare(stores, sample, kakao_geocode(key), model=model)
        except RuntimeError as error:
            print(error, file=sys.stderr)
            return 1
    print(json.dumps(report, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
