"""분석 작업 실행기(동시 실행 수 제한, 종료 시 취소)와 앱 시작 때 여는 조건. DB 없음."""

import asyncio
import uuid

import pytest

from app.config import Settings
from app.contracts import service
from app.contracts.dependencies import (
    ContractAnalyzer,
    open_contract_analyzer,
    open_law_services,
)


def test_analyzer_limits_concurrent_jobs(monkeypatch):
    running, peak, finished = 0, 0, []

    async def fake_run(session_factory, store, services, contract_id, files):
        nonlocal running, peak
        running += 1
        peak = max(peak, running)
        await asyncio.sleep(0.01)
        running -= 1
        finished.append(contract_id)

    monkeypatch.setattr(service, "run_analysis", fake_run)

    async def scenario():
        analyzer = ContractAnalyzer(None, None, None, concurrency=2)
        ids = [uuid.uuid4() for _ in range(5)]
        for contract_id in ids:
            analyzer.start(contract_id, [])
        # 시험에서만 내부 작업 목록을 기다린다.
        await asyncio.gather(*list(analyzer._tasks))
        return ids

    ids = asyncio.run(scenario())

    assert peak == 2
    assert sorted(finished) == sorted(ids)


def test_analyzer_error_does_not_escape(monkeypatch, caplog):
    async def broken(*args):
        raise RuntimeError("계약서 원문")

    monkeypatch.setattr(service, "run_analysis", broken)

    async def scenario():
        analyzer = ContractAnalyzer(None, None, None, concurrency=1)
        analyzer.start(uuid.uuid4(), [])
        await asyncio.sleep(0.01)
        await analyzer.close()

    asyncio.run(scenario())

    assert "RuntimeError" in caplog.text
    assert "계약서 원문" not in caplog.text


def test_close_cancels_running_jobs(monkeypatch):
    cancelled = []

    async def hang(*args):
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            cancelled.append(True)
            raise

    monkeypatch.setattr(service, "run_analysis", hang)

    async def scenario():
        analyzer = ContractAnalyzer(None, None, None, concurrency=1)
        analyzer.start(uuid.uuid4(), [])
        await asyncio.sleep(0.01)
        await analyzer.close()

    asyncio.run(scenario())

    assert cancelled == [True]


async def _open(settings, session_factory):
    async with open_contract_analyzer(settings, session_factory, None) as analyzer:
        return analyzer


def test_analyzer_is_not_opened_without_database_or_services(monkeypatch):
    configured = Settings(
        azure_docintel_endpoint="https://example.test",
        azure_language_endpoint="https://example.test",
        azure_openai_endpoint="https://example.test",
        azure_openai_deployment="example",
    )
    # 분석 서비스 주소가 없으면 None이고 A15는 503이다.
    monkeypatch.setattr(service, "settings", Settings(azure_openai_endpoint=None))
    assert asyncio.run(_open(configured, session_factory=object())) is None
    # DB가 없어도 None이다.
    monkeypatch.setattr(service, "settings", configured)
    assert asyncio.run(_open(configured, session_factory=None)) is None


SEARCH_SETTINGS = {
    "azure_openai_endpoint": "https://example.test",
    "azure_search_endpoint": "https://search.example.test",
    "azure_search_index": "law-articles",
    "azure_openai_embedding_deployment": "example-embedding",
}


async def _open_laws(settings, llm):
    # 클라이언트를 열고 닫기만 한다. 호출하지 않아 자격 증명은 쓰이지 않는다.
    async with open_law_services(settings, object(), llm) as laws:
        return laws


@pytest.mark.parametrize(
    "missing",
    ["azure_search_endpoint", "azure_search_index", "azure_openai_embedding_deployment"],
)
def test_law_search_is_off_when_a_setting_is_missing(monkeypatch, missing):
    settings = Settings(**{**SEARCH_SETTINGS, missing: None})
    monkeypatch.setattr(service, "settings", settings)

    assert asyncio.run(_open_laws(settings, llm=object())) is None


def test_law_search_opens_with_all_settings(monkeypatch):
    settings = Settings(**SEARCH_SETTINGS)
    monkeypatch.setattr(service, "settings", settings)
    llm = object()

    laws = asyncio.run(_open_laws(settings, llm))

    assert laws.llm is llm
    assert type(laws.embedder).__name__ == "AzureEmbeddingClient"
    assert type(laws.searcher).__name__ == "AzureLawIndex"
