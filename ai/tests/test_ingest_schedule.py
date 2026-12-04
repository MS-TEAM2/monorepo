"""수집 예약 실행: 어떤 수집을 부르는지, 실패가 이어지고 기록되는지 (DB 없이, 가짜 값).

실제 반영과 재실행 중복 0건은 `test_ingest_area_stats.py`·`test_ingest_licenses.py`의 DB 테스트가
확인한다. 여기서는 예약 실행이 그 함수들을 올바르게 엮는지만 본다.
"""

import json
import types
import uuid

import numpy as np
import pytest

from ai_core.ingest import schedule
from ai_core.ingest.area_stats import SourceError
from ai_core.ingest.licenses import FetchError
from ai_core.ingest.load import LoadSummary

ENGINE = object()


class Boundaries:
    active = np.array([True])


def area_result(quarter: str | None):
    return types.SimpleNamespace(base_quarter=quarter)


@pytest.fixture
def failures(monkeypatch):
    """`record_failure` 호출을 모은다."""
    calls: list[tuple[str, str]] = []

    def record(engine, dataset, error):
        calls.append((dataset, type(error).__name__))
        return uuid.uuid4()

    monkeypatch.setattr(schedule, "record_failure", record)
    return calls


@pytest.fixture
def weekly(monkeypatch):
    """상권분석서비스 3종을 가짜로 바꾼다. 반영한 데이터 이름을 `loaded`에 모은다."""
    loaded: list[str] = []
    state = {"quarters": {}, "known": {}, "errors": {}}

    def read(stats_dir, dataset):
        if dataset.name in state["errors"]:
            raise state["errors"][dataset.name]
        return dataset.name

    monkeypatch.setattr(schedule, "read_dataset", read)
    monkeypatch.setattr(schedule, "clean", lambda ds, raw: area_result(state["quarters"][raw]))
    monkeypatch.setattr(schedule, "latest_quarter", lambda engine, name: state["known"].get(name))

    def load_area(engine, result):
        loaded.append(result.base_quarter)
        return uuid.uuid4()

    monkeypatch.setattr("ai_core.ingest.area_load.load_area", load_area)
    state["loaded"] = loaded
    return state


def test_weekly_는_새_분기만_반영한다(weekly, failures):
    weekly["quarters"] = {
        "region_store_stats": "20254",
        "region_sales": "20254",
        "region_population": "20262",
    }
    weekly["known"] = {"region_store_stats": "20254", "region_sales": "20253"}

    reports = schedule.run_weekly(ENGINE, "dir")

    assert {r["dataset"]: r["status"] for r in reports} == {
        "region_store_stats": "up_to_date",  # 같은 분기는 다시 반영하지 않는다
        "region_sales": "succeeded",
        "region_population": "succeeded",  # 직전 성공본이 없으면 반영한다
    }
    assert weekly["loaded"] == ["20254", "20262"]
    assert failures == []


def test_weekly_원천이_없어도_다음_데이터를_계속하고_실패를_남긴다(weekly, failures):
    weekly["quarters"] = {"region_sales": "20254", "region_population": "20262"}
    weekly["errors"] = {"region_store_stats": SourceError("원천 파일이 없습니다")}

    reports = schedule.run_weekly(ENGINE, "dir")

    assert [r["status"] for r in reports] == ["failed", "succeeded", "succeeded"]
    assert failures == [("region_store_stats", "SourceError")]
    # 오류 메시지는 보고에 넣지 않는다(경로·접속 정보가 섞일 수 있다).
    assert "원천 파일" not in json.dumps(reports, ensure_ascii=False)


def test_weekly_DB_오류는_종류만_보고한다(weekly, failures, monkeypatch):
    weekly["quarters"] = {n: "20254" for n in ("region_store_stats", "region_sales")}
    weekly["quarters"]["region_population"] = "20254"

    def boom(engine, result):
        raise RuntimeError("postgresql://user:secret@host/db")

    monkeypatch.setattr("ai_core.ingest.area_load.load_area", boom)

    reports = schedule.run_weekly(ENGINE, "dir")

    assert {r["status"] for r in reports} == {"failed"}
    assert "secret" not in json.dumps(reports)
    # load_area가 스스로 failed로 남기므로 여기서 한 번 더 남기지 않는다.
    assert failures == []


@pytest.fixture
def daily(monkeypatch):
    loaded: list[str] = []
    state = {"fetch_errors": {}, "loaded": loaded}
    monkeypatch.setattr(schedule, "read_boundaries", lambda engine: Boundaries())

    def fetch(source, key):
        assert key == "KEY"
        if source.dataset in state["fetch_errors"]:
            raise state["fetch_errors"][source.dataset]
        return source.dataset

    monkeypatch.setattr(schedule, "fetch_api", fetch)
    monkeypatch.setattr(
        schedule, "clean_licenses", lambda s, raw: types.SimpleNamespace(stores=raw)
    )
    monkeypatch.setattr(schedule, "locate", lambda stores, boundaries: stores)
    monkeypatch.setattr(
        schedule, "fill_all", lambda frames: (dict(frames), dict.fromkeys(frames, 0))
    )

    def load(engine, source, result):
        loaded.append(source.dataset)
        return LoadSummary(uuid.uuid4(), 1, 0, 0)  # 실제 반환 형식 그대로

    monkeypatch.setattr(schedule, "load_stores", load)
    return state


def test_daily_는_인허가_3종을_모두_반영한다(daily, failures):
    reports = schedule.run_daily(ENGINE, "KEY")

    assert daily["loaded"] == ["stores_general", "stores_rest", "stores_bakery"]
    assert {r["status"] for r in reports} == {"succeeded"}
    assert failures == []


def test_daily_한_원천이_실패해도_나머지를_반영하고_실패를_남긴다(daily, failures):
    daily["fetch_errors"] = {"stores_rest": FetchError("HTTP 500 key=KEY")}

    reports = schedule.run_daily(ENGINE, "KEY")

    assert [r["status"] for r in reports] == ["succeeded", "failed", "succeeded"]
    assert daily["loaded"] == ["stores_general", "stores_bakery"]  # 실패한 원천은 반영하지 않는다
    assert failures == [("stores_rest", "FetchError")]
    assert "KEY" not in json.dumps(reports)


def test_daily_경계가_없으면_아무것도_반영하지_않고_실패를_남긴다(daily, failures, monkeypatch):
    monkeypatch.setattr(schedule, "read_boundaries", lambda engine: None)

    reports = schedule.run_daily(ENGINE, "KEY")

    assert daily["loaded"] == []
    assert {r["status"] for r in reports} == {"failed"}
    assert [d for d, _ in failures] == ["stores_general", "stores_rest", "stores_bakery"]


# ---------- 명령줄 ----------
def test_main_실패가_하나라도_있으면_종료_코드_1(monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_URL", "postgresql://x")
    monkeypatch.setenv("SEOUL_OPENAPI_KEY", "KEY")
    monkeypatch.setattr(
        schedule, "run_daily", lambda e, k: [{"status": "succeeded"}, {"status": "failed"}]
    )

    assert schedule.main(["daily"], connect=lambda url: ENGINE) == 1
    assert len(capsys.readouterr().out.strip().splitlines()) == 2


def test_main_모두_성공하면_0(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "postgresql://x")
    monkeypatch.setattr(schedule, "run_weekly", lambda e, d: [{"status": "up_to_date"}])

    assert schedule.main(["weekly", "--stats-dir", "dir"], connect=lambda url: ENGINE) == 0


def test_main_접속에_실패하면_종류만_출력하고_1(monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_URL", "postgresql://user:secret@h/db")

    def connect(url):
        raise RuntimeError(url)

    assert schedule.main(["weekly", "--stats-dir", "dir"], connect=connect) == 1
    out = capsys.readouterr().out
    assert "RuntimeError" in out and "secret" not in out


@pytest.mark.parametrize(
    ("argv", "env"),
    [
        (["daily"], {}),  # DATABASE_URL 없음
        (["daily"], {"DATABASE_URL": "postgresql://x"}),  # SEOUL_OPENAPI_KEY 없음
    ],
)
def test_main_필수_환경_변수가_없으면_종료(monkeypatch, argv, env):
    for name in ("DATABASE_URL", "SEOUL_OPENAPI_KEY"):
        monkeypatch.delenv(name, raising=False)
    for name, value in env.items():
        monkeypatch.setenv(name, value)

    with pytest.raises(SystemExit):
        schedule.main(argv, connect=lambda url: ENGINE)
