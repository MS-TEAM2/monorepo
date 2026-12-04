"""수집 예약 실행 진입점. 스케줄러(Container Apps Job)가 한 번 실행하고 끝나는 명령이다.

    # 매일: 인허가 3종 (SEOUL_OPENAPI_KEY, DATABASE_URL 필요)
    uv run python -m ai_core.ingest.schedule daily
    # 매주: 새 분기가 있을 때만 상권분석서비스 3종 반영 (DATABASE_URL 필요)
    uv run python -m ai_core.ingest.schedule weekly --stats-dir <서울시_상권분석서비스 폴더>

기존 수집(`python -m ai_core.ingest`, `ai_core.ingest.area_stats`)을 그대로 부르고,
원천마다 따로 실행한다. 한 원천이 실패해도 다음 원천은 계속하고 종료 코드만 1이 된다.
실패는 `ingest_runs`에 `failed`로 남기며(오류 종류만, 메시지는 남기지 않는다) 직전 성공본은
그대로다. 다시 실행해도 같은 키로 덮어써 중복이 생기지 않는다.

상권분석서비스 원천 파일은 사람이 분기마다 Blob의 `raw` 컨테이너에 올리고, job의 시작 명령이
`--stats-dir` 폴더로 내려받는다(infra/README.md). 이 모듈은 Azure SDK를 쓰지 않는다.
"""

import argparse
import json
import os
import sys
import uuid
from collections.abc import Callable
from pathlib import Path

from sqlalchemy import Engine, func, select

from ai_core.ingest.area_stats import DATASETS, SourceError, clean, read_dataset
from ai_core.ingest.coord_fill import fill_all
from ai_core.ingest.coords import locate
from ai_core.ingest.licenses import SOURCES, FetchError, fetch_api, iter_sources
from ai_core.ingest.licenses import clean as clean_licenses
from ai_core.ingest.load import _now, ingest_runs, load_stores, make_engine, read_boundaries


def record_failure(engine: Engine, dataset: str, error: Exception) -> uuid.UUID:
    """읽기·내려받기 단계의 실패를 수집 이력에 남긴다. 오류 메시지는 남기지 않는다."""
    run_id = uuid.uuid4()
    now = _now()
    with engine.begin() as conn:
        conn.execute(
            ingest_runs.insert().values(
                id=run_id,
                dataset=dataset,
                status="failed",
                error_code=type(error).__name__,
                started_at=now,
                finished_at=now,
            )
        )
    return run_id


def latest_quarter(engine: Engine, dataset: str) -> str | None:
    """직전에 성공한 반영의 기준 분기. 없으면 None."""
    with engine.connect() as conn:
        return conn.scalar(
            select(func.max(ingest_runs.c.base_quarter)).where(
                ingest_runs.c.dataset == dataset, ingest_runs.c.status == "succeeded"
            )
        )


def run_daily(engine: Engine, api_key: str) -> list[dict]:
    """인허가 3종을 API로 받아 반영한다. 원천마다 결과 한 줄을 돌려준다."""
    boundaries = read_boundaries(engine)
    if boundaries is None or not boundaries.active.any():
        # 경계 없이 반영하면 모든 매장의 dong_code가 비워진 채 덮어써진다.
        err = SourceError("regions에 현재 행정동 경계가 없습니다")
        return [
            {"dataset": s.dataset, "status": "failed", "error": type(err).__name__}
            | {"run_id": str(record_failure(engine, s.dataset, err))}
            for s in iter_sources(None)
        ]
    # 모두 받아 정리한 뒤, 받은 원천을 합친 지번 기준표로 좌표를 채운다(SCRUM-363).
    reports: dict[str, dict] = {}
    results = {}
    for source in iter_sources(None):
        reports[source.name] = {"dataset": source.dataset}
        try:
            results[source.name] = clean_licenses(source, fetch_api(source, api_key))
        except (FetchError, OSError) as e:
            reports[source.name] |= _failed(engine, source.dataset, e)
        except Exception as e:
            reports[source.name] |= {"status": "failed", "error": type(e).__name__}
    filled, fill_counts = fill_all({k: r.stores for k, r in results.items()})
    for name, result in results.items():
        source, report = SOURCES[name], reports[name]
        try:
            result.stores = locate(filled[name], boundaries)
            summary = load_stores(engine, source, result)  # 실패하면 스스로 failed로 남긴다.
            report |= {
                "status": "succeeded",
                "run_id": str(summary.run_id),
                "rows": summary.row_count,
                "filled_lot_match": fill_counts[name],
            }
        except Exception as e:  # DB 오류 등. 접속 정보가 섞일 수 있어 종류만 출력한다.
            report |= {"status": "failed", "error": type(e).__name__}
    return list(reports.values())


def run_weekly(engine: Engine, stats_dir: Path) -> list[dict]:
    """상권분석서비스 3종 중 직전 성공본보다 새 분기가 있는 것만 반영한다."""
    from ai_core.ingest.area_load import load_area

    reports = []
    for name, dataset in DATASETS.items():
        report: dict = {"dataset": name}
        try:
            result = clean(dataset, read_dataset(stats_dir, dataset))
            known = latest_quarter(engine, name)
            if (
                known is not None
                and result.base_quarter is not None
                and (result.base_quarter <= known)
            ):
                report |= {"status": "up_to_date", "base_quarter": known}
            else:
                run_id = load_area(engine, result)  # 실패하면 스스로 failed로 남긴다.
                report |= {
                    "status": "succeeded",
                    "run_id": str(run_id),
                    "base_quarter": result.base_quarter,
                }
        except (SourceError, OSError) as e:
            report |= _failed(engine, name, e)
        except Exception as e:  # DB 오류 등. 접속 정보가 섞일 수 있어 종류만 출력한다.
            report |= {"status": "failed", "error": type(e).__name__}
        reports.append(report)
    return reports


def _failed(engine: Engine, dataset: str, error: Exception) -> dict:
    return {
        "status": "failed",
        "error": type(error).__name__,
        "run_id": str(record_failure(engine, dataset, error)),
    }


def main(argv: list[str] | None = None, *, connect: Callable[[str], Engine] = make_engine) -> int:
    parser = argparse.ArgumentParser(prog="python -m ai_core.ingest.schedule")
    sub = parser.add_subparsers(dest="mode", required=True)
    sub.add_parser("daily", help="인허가 3종 (매일)")
    weekly = sub.add_parser("weekly", help="상권분석서비스 3종, 새 분기만 (매주)")
    weekly.add_argument("--stats-dir", type=Path, required=True)
    args = parser.parse_args(argv)

    url = os.environ.get("DATABASE_URL")
    if not url:
        parser.error("DATABASE_URL 환경 변수가 없습니다")
    if args.mode == "daily":
        api_key = os.environ.get("SEOUL_OPENAPI_KEY")
        if not api_key:
            parser.error("SEOUL_OPENAPI_KEY 환경 변수가 없습니다")
    try:
        engine = connect(url)
        reports = (
            run_daily(engine, api_key)
            if args.mode == "daily"
            else run_weekly(engine, args.stats_dir)
        )
    except Exception as e:  # 접속 정보가 섞일 수 있어 종류만 출력한다.
        print(json.dumps({"status": "failed", "error": type(e).__name__}, ensure_ascii=False))
        return 1
    for report in reports:
        print(json.dumps(report, ensure_ascii=False, default=str))
    return 1 if any(r["status"] == "failed" for r in reports) else 0


if __name__ == "__main__":
    sys.exit(main())
