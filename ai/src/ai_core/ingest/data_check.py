"""데이터 확인 1–3 판정 보고. 기준: Notion 기획서 18번(데이터 확인과 대안, 판정표), 스펙 R7.

    # 내려받은 원천 파일로 1–3을 계산하고 판정표 결과를 출력한다 (DB 없음)
    uv run python -m ai_core.ingest.data_check --csv-dir <인허가 CSV 폴더> \\
        --stats-dir <서울시_상권분석서비스 폴더> [--geojson <행정동 경계>] [--as-of YYYY-MM-DD] \\
        [--out <새 JSON 파일>]

- 1번 최신성: 일반음식점의 마지막 갱신일이 확인일로부터 14일 안이고, 확인 연도 8–11월에
  인허가와 폐업이 모두 있으면 통과. 휴게음식점·제과점은 참고로 함께 보고한다.
- 2번 업종 매핑: 2023–2025년 개업과 현재 영업 매장이 각각 90% 이상이면 통과(`mapping_rates`).
  2021년 이후 개업은 참고값이다. 확정 팝업(2026-11-26 결정, `labels.popup_reasons`)은 비대상처럼
  분모에서 빼고 `excluded_by`에 사유를 남긴다. 빼기 전 매핑률은 `rates_before_popup`에 둔다.
- 3번 유동인구: 행정동 2026년 2분기 값이 있으면 자료 조건은 통과. 연속 분기의 급변을
  "설명할 수 있는지"는 사람이 판단하므로 변화율과 크게 변한 동만 뽑고 `needs_review`로 둔다.
- 판정: 판정표의 행 중 결과와 맞는 행을 모두 돌려준다. 1번이 실패하면 대안 사용과 모두 실패,
  3번이 사람 확인 전이면 통과와 실패를 모두 후보로 둔다. 어느 대안을 쓸지는 팀이 정한다.
- 행정동 결합률(스펙 성공 기준)은 판정표 항목이 아니어서 `--geojson`이 있을 때 참고로만 낸다.
"""

import argparse
import json
import sys
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pandas as pd

from ai_core.ingest import area_stats
from ai_core.ingest.categories import EXCLUDED
from ai_core.ingest.licenses import CleanResult, clean, iter_sources, read_csv_file
from ai_core.ingest.mapping import PASS_RATE, mapping_rates
from ai_core.survival.labels import popup_reasons

FRESH_DAYS = 14  # 1번: 최근 14일 안의 갱신
CHECK_MONTHS = (8, 11)  # 1번: 8–11월에 인허가·폐업이 모두 존재
FRESHNESS_SOURCE = "general"  # 1번은 일반음식점으로 판정한다
MAPPING_SCOPES = ("licensed_2023_2025", "open_now")  # 2번 판정 범위. 2021년 이후는 참고
MAPPING_FALLBACK_RATE = 80.0  # 2번 대안 E: 80–90%는 누락률 표시 후 진행, 80% 미만은 범위 축소
POPULATION_QUARTER = "20262"  # 3번: 행정동 2026년 2분기 값
SWING_PCT = 30.0  # 3번: 사람이 확인할 동별 분기 변화의 크기(보고용, 판정 기준 아님)
SWING_TOP = 10

PASS, FAIL = "pass", "fail"
ALTERNATIVE, ALL_FAILED = "alternative", "all_failed"  # 1번 실패 뒤 팀이 정하는 두 갈래
NEEDS_REVIEW = "needs_review"
ANY = "any"

# 기획서 18번 판정표: (1번 최신성, 2번 매핑, 3번 유동인구, 진행)
DECISION_TABLE = (
    (PASS, PASS, PASS, "계획대로"),
    (PASS, PASS, FAIL, "상권 요약의 유동인구만 조정하고 계획대로"),
    (PASS, FAIL, ANY, "업종 통합·제외 후 진행"),
    (ALTERNATIVE, PASS, ANY, "기준일 표시와 기능 축소 후 진행"),
    (ALTERNATIVE, FAIL, ANY, "기능 축소와 업종 통합·제외 후 팀 재확인"),
    (ALL_FAILED, ANY, ANY, "서비스 범위를 다시 승인"),
)
KST = ZoneInfo("Asia/Seoul")


# ---------- 1번 최신성 ----------
def freshness(result: CleanResult, as_of: date) -> dict:
    """한 원천의 마지막 갱신일과 확인 연도 8–11월의 인허가·폐업 건수."""
    stores = result.stores
    base = result.base_date
    days = (as_of - base).days if base else None
    first, last = CHECK_MONTHS

    def in_window(column: str) -> int:
        d = pd.to_datetime(stores[column], errors="coerce")
        return int((d.dt.year.eq(as_of.year) & d.dt.month.between(first, last)).sum())

    licensed, closed = in_window("licensed_on"), in_window("closed_on")
    recent = days is not None and days <= FRESH_DAYS
    return {
        "last_updated": base.isoformat() if base else None,
        "days_since_update": days,
        "updated_within_days": recent,
        f"licensed_{first}_{last}": licensed,
        f"closed_{first}_{last}": closed,
        "passed": recent and licensed > 0 and closed > 0,
    }


# ---------- 2번 업종 매핑 ----------
def mapping_check(stores: pd.DataFrame, popup: pd.Series | None = None) -> dict:
    """`mapping_rates` 결과에 판정 범위의 통과 여부와 대안 E 구간을 붙인다.

    popup(`stores`와 같은 인덱스의 확정 팝업 사유, 아니면 NA)을 주면 그 매장을 분모에서 뺀다.
    """
    before = None
    if popup is not None:
        before = {k: v["rate"] for k, v in mapping_rates(stores)["rates"].items()}
        hit = popup.notna() & (stores["mapping_status"] != EXCLUDED)
        stores = stores.copy()
        stores.loc[hit, "mapping_status"] = EXCLUDED
        reason = "popup_" + popup[hit].astype(str)
        stores.loc[hit, "mapping_reason"] = reason.str.replace("popup_popup_", "popup_")
    report = mapping_rates(stores)
    if before is not None:
        report["rates_before_popup"] = before
    for name, scope in report["rates"].items():
        scope["band"] = _band(scope["rate"])
        scope["judged"] = name in MAPPING_SCOPES
    report["passed"] = all(report["rates"][s]["passed"] for s in MAPPING_SCOPES)
    return report


def _band(rate: float | None) -> str | None:
    if rate is None:
        return None
    if rate >= PASS_RATE:
        return PASS
    if rate >= MAPPING_FALLBACK_RATE:
        return "80_90_show_missing_rate"  # 대안 E: 누락률을 표시하고 진행
    return "below_80_reduce_scope"  # 대안 E: 외식 전체 또는 매핑이 확실한 업종만


# ---------- 3번 유동인구 ----------
def population_check(rows: pd.DataFrame, names: dict[str, str] | None = None) -> dict:
    """`area_stats.clean`(region_population)의 행. 분기별 서울 합계 변화와 크게 변한 동.

    names(`source_code` → 동 이름)를 주면 크게 변한 동에 이름을 붙인다(사람이 설명할 때 쓴다).
    """
    names = names or {}
    totals = rows.pivot_table(index="source_code", columns="quarter", values="total", aggfunc="sum")
    quarters = sorted(totals.columns)
    seoul = totals.sum()
    seoul_change = (seoul.pct_change() * 100).round(2).dropna()

    has_target = POPULATION_QUARTER in quarters
    previous = _previous(quarters, POPULATION_QUARTER)
    missing: list[str] = []
    if has_target and previous:
        missing = sorted(
            set(totals.index[totals[previous].notna()])
            - set(totals.index[totals[POPULATION_QUARTER].notna()])
        )

    change = (totals.pct_change(axis=1, fill_method=None) * 100).iloc[:, 1:]
    swings = change.stack().rename("change_pct").reset_index()
    swings = swings[swings["change_pct"].abs() >= SWING_PCT]
    top = swings.reindex(swings["change_pct"].abs().sort_values(ascending=False).index).head(
        SWING_TOP
    )

    data_ok = has_target and not missing
    return {
        "quarters": [quarters[0], quarters[-1], len(quarters)] if quarters else [],
        "target_quarter": POPULATION_QUARTER,
        "has_target_quarter": has_target,
        "dongs_in_target_quarter": int(totals[POPULATION_QUARTER].notna().sum())
        if has_target
        else 0,
        "dongs_missing_from_previous": missing,
        "seoul_change_pct": {q: float(v) for q, v in seoul_change.items()},
        "seoul_max_abs_change_pct": float(seoul_change.abs().max()) if len(seoul_change) else None,
        "dong_swings_over_pct": SWING_PCT,
        "dong_swing_count": len(swings),
        "dong_swings_top": [
            {
                "source_code": r.source_code,
                "name": names.get(r.source_code),
                "quarter": r.quarter,
                "change_pct": round(r.change_pct, 1),
            }
            for r in top.itertuples()
        ],
        # 자료가 없으면 실패. 있으면 급변 설명은 사람이 판단한다.
        "status": NEEDS_REVIEW if data_ok else FAIL,
    }


def _previous(quarters: list[str], quarter: str) -> str | None:
    earlier = [q for q in quarters if q < quarter]
    return earlier[-1] if earlier else None


# ---------- 판정 ----------
@dataclass(frozen=True)
class Outcomes:
    freshness: frozenset[str]
    mapping: frozenset[str]
    population: frozenset[str]


def outcomes(fresh_passed: bool, mapping_passed: bool, population_status: str) -> Outcomes:
    """세 결과를 판정표의 값으로 바꾼다. 아직 정해지지 않은 항목은 가능한 값을 모두 둔다."""
    return Outcomes(
        freshness=frozenset({PASS} if fresh_passed else {ALTERNATIVE, ALL_FAILED}),
        mapping=frozenset({PASS if mapping_passed else FAIL}),
        population=frozenset(
            {PASS, FAIL} if population_status == NEEDS_REVIEW else {population_status}
        ),
    )


def decide(o: Outcomes) -> list[dict]:
    """판정표에서 맞는 행을 모두 돌려준다. 후보가 하나면 판정이 정해진 것이다."""

    def hit(cell: str, values: frozenset[str]) -> bool:
        return cell == ANY or cell in values

    return [
        {"freshness": f, "mapping": m, "population": p, "decision": d}
        for f, m, p, d in DECISION_TABLE
        if hit(f, o.freshness) and hit(m, o.mapping) and hit(p, o.population)
    ]


# ---------- 실행 ----------
def build_report(
    cleaned: dict[str, CleanResult],
    population_rows: pd.DataFrame,
    as_of: date,
    location: dict | None = None,
    dong_names: dict[str, str] | None = None,
) -> dict:
    fresh = {name: freshness(result, as_of) for name, result in cleaned.items()}
    stores = pd.concat([r.stores for r in cleaned.values()], ignore_index=True)
    mapping = mapping_check(stores, popup_reasons(stores))
    population = population_check(population_rows, dong_names)
    o = outcomes(fresh[FRESHNESS_SOURCE]["passed"], mapping["passed"], population["status"])
    rows = decide(o)
    report = {
        "as_of": as_of.isoformat(),
        "check_1_freshness": {"judged_source": FRESHNESS_SOURCE, "sources": fresh},
        "check_2_mapping": mapping,
        "check_3_population": population,
        "decision_candidates": rows,
        "decided": rows[0]["decision"] if len(rows) == 1 else None,
    }
    if location is not None:
        report["reference_dong_join"] = location
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m ai_core.ingest.data_check", description="데이터 확인 1–3 판정 보고"
    )
    parser.add_argument("--csv-dir", type=Path, required=True, help="인허가 CSV 3종 폴더")
    parser.add_argument("--stats-dir", type=Path, required=True, help="서울시_상권분석서비스 폴더")
    parser.add_argument("--geojson", type=Path, help="참고용 행정동 결합률을 낼 경계 GeoJSON")
    parser.add_argument("--as-of", type=date.fromisoformat, help="확인일(기본: 오늘, 한국 날짜)")
    parser.add_argument("--out", type=Path, help="보고 JSON을 저장할 새 파일")
    args = parser.parse_args(argv)
    if args.out and args.out.exists():
        parser.error(f"{args.out}이 이미 있습니다. 덮어쓰지 않으니 새 경로를 주세요")
    as_of = args.as_of or datetime.now(KST).date()

    cleaned, files = {}, {}
    for source in iter_sources():
        path = args.csv_dir / source.file_name
        cleaned[source.name] = clean(source, read_csv_file(path))
        files[source.name] = _modified_on(path)
    dataset = area_stats.DATASETS["region_population"]
    area = area_stats.clean(dataset, area_stats.read_dataset(args.stats_dir, dataset))
    dong_names = dict(zip(area.regions["source_code"], area.regions["name"], strict=True))

    location = None
    if args.geojson:
        from ai_core.ingest.boundaries import read_admdong
        from ai_core.ingest.coords import Boundaries, locate, location_report

        boundaries = Boundaries.from_frame(read_admdong(args.geojson))
        stores = pd.concat([r.stores for r in cleaned.values()], ignore_index=True)
        location = location_report(locate(stores, boundaries))

    report = build_report(cleaned, area.rows, as_of, location, dong_names)
    report["files_modified_on"] = files  # 원천 파일을 받은 날(데이터 버전 기록용)
    text = json.dumps(report, ensure_ascii=False, indent=1, default=str)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text, encoding="utf-8")
    print(text)
    return 0


def _modified_on(path: Path) -> str:
    return datetime.fromtimestamp(path.stat().st_mtime, KST).date().isoformat()


if __name__ == "__main__":
    sys.exit(main())
