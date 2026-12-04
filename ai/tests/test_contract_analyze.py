import asyncio
import json

import pytest

from ai_core.contract import extract, risk
from ai_core.contract.extract_fake import FakeLlmClient
from ai_core.contract.law_review import LawServices
from ai_core.contract.law_search import LawArticle, LawHit
from ai_core.contract.law_search_fake import FakeEmbedder, FakeLawSearcher
from ai_core.contract.ocr import (
    ERROR_SERVICE_UNAVAILABLE,
    ERROR_UNREADABLE,
    OcrDocument,
    OcrError,
    OcrPage,
)
from ai_core.contract.ocr_fake import FakeOcrClient
from ai_core.contract.pii_detect import PiiDetectionError
from ai_core.predict import (
    ERROR_ANALYSIS_FAILED,
    ERROR_MASKING_FAILED,
    ContractAnalysis,
    analyze_contract,
)

FILES = [("image/jpeg", b"a"), ("image/jpeg", b"b"), ("application/pdf", b"%PDF")]
# 가짜 계약서 한 쪽. 실제 계약서가 아니다.
LINES = (
    "임대차 계약서",
    # 부가세 표기가 없으면 R04가 코드로 더해진다(SCRUM-229). 이 시험은 R02만 본다.
    "월 차임 2,700,000원(부가세 별도)",
    "임차인은 모든 시설을 원상복구한다",
    # 금액·기간·주제 줄이 아닌 일반 조항. 추가 확인 항목 후보가 된다(SCRUM-268)
    "임대인은 예고 없이 점포에 들어올 수 있다",
)
PAGES = (OcrPage(1, LINES, 0.99),)


class FakeDetector:
    def __init__(self, error: Exception | None = None):
        self.error = error
        self.calls = 0

    async def detect(self, texts):
        self.calls += 1
        if self.error is not None:
            raise self.error
        return [[] for _ in texts]


def llm(terms: dict | None = None, findings: list | None = None, **kwargs) -> FakeLlmClient:
    def answer(system: str, user: str) -> str:
        if system == extract.SYSTEM_PROMPT:
            return json.dumps({"terms": terms or {}}, ensure_ascii=False)
        assert system == risk.SYSTEM_PROMPT
        return json.dumps({"findings": findings or []}, ensure_ascii=False)

    return FakeLlmClient(answer, **kwargs)


class FailSecondWait(FakeOcrClient):
    async def wait(self, result_id: str) -> OcrDocument:
        if result_id == "fake-2":
            self.calls.append(("wait", result_id))
            raise OcrError(ERROR_SERVICE_UNAVAILABLE)
        return await super().wait(result_id)


def recorder():
    events: list[tuple] = []

    async def on_ocr_start(index: int) -> None:
        events.append(("start", index))

    async def on_result_id(index: int, result_id: str) -> None:
        events.append(("result_id", index, result_id))

    async def on_deleted(index: int, result_id: str) -> None:
        events.append(("deleted", index, result_id))

    async def on_step(step: str) -> None:
        events.append(("step", step))

    return events, {
        "on_ocr_start": on_ocr_start,
        "on_result_id": on_result_id,
        "on_deleted": on_deleted,
        "on_step": on_step,
    }


def analyze(files=FILES, client=None, detector=None, llm_client=None, callbacks=None):
    return analyze_contract(
        files,
        client=client or FakeOcrClient(PAGES),
        detector=detector or FakeDetector(),
        llm=llm_client or llm(),
        **callbacks,
    )


def test_each_file_reports_start_id_then_deletion_then_steps():
    client = FakeOcrClient(PAGES)
    events, callbacks = recorder()

    result = asyncio.run(analyze(client=client, callbacks=callbacks))

    assert events == [
        ("start", 0),
        ("result_id", 0, "fake-1"),
        ("deleted", 0, "fake-1"),
        ("start", 1),
        ("result_id", 1, "fake-2"),
        ("deleted", 1, "fake-2"),
        ("start", 2),
        ("result_id", 2, "fake-3"),
        ("deleted", 2, "fake-3"),
        ("step", "masking"),
        ("step", "analysis"),
    ]
    assert result.error_code is None
    assert client.stored == set()


def test_success_returns_all_terms_and_findings():
    terms = {"monthly_rent": {"value": 2_700_000, "page": 1, "line": 2, "confidence": 0.95}}
    findings = [{"rule_id": "R02", "page": 1, "line": 3, "confidence": 0.9}]
    _, callbacks = recorder()

    result = asyncio.run(analyze(FILES[:1], llm_client=llm(terms, findings), callbacks=callbacks))

    assert list(result.terms) == list(extract.TERM_KEYS)
    assert result.terms["monthly_rent"].value == 2_700_000
    assert result.terms["deposit"].value is None
    [finding] = result.findings
    assert (finding.rule_id, finding.page_no, finding.evidence_text) == ("R02", 1, LINES[2])


def test_ocr_failure_deletes_started_files_and_stops():
    client = FailSecondWait(PAGES)
    events, callbacks = recorder()
    detector = FakeDetector()

    result = asyncio.run(analyze(client=client, detector=detector, callbacks=callbacks))

    assert result == ContractAnalysis.failed(ERROR_SERVICE_UNAVAILABLE)
    assert ("deleted", 0, "fake-1") in events and ("deleted", 1, "fake-2") in events
    assert ("start", 2) not in events  # 남은 파일은 시작하지 않는다
    assert client.stored == set()
    assert detector.calls == 0


def test_unreadable_file_is_reported_with_its_code():
    _, callbacks = recorder()
    client = FakeOcrClient(wait_error=ERROR_UNREADABLE)

    assert asyncio.run(analyze(client=client, callbacks=callbacks)).error_code == ERROR_UNREADABLE


@pytest.mark.parametrize("error", [PiiDetectionError("timeout"), RuntimeError("bug")])
def test_masking_failure_never_reaches_llm(error):
    events, callbacks = recorder()
    llm_client = llm()

    result = asyncio.run(
        analyze(detector=FakeDetector(error), llm_client=llm_client, callbacks=callbacks)
    )

    assert result == ContractAnalysis.failed(ERROR_MASKING_FAILED)
    assert llm_client.calls == []
    assert ("step", "analysis") not in events


@pytest.mark.parametrize(
    "llm_client",
    [llm(error=True), FakeLlmClient("not json")],
)
def test_llm_failure_is_analysis_failed(llm_client):
    _, callbacks = recorder()

    result = asyncio.run(analyze(llm_client=llm_client, callbacks=callbacks))

    assert result == ContractAnalysis.failed(ERROR_ANALYSIS_FAILED)


class Stop(Exception):
    """BE 가 취소된 작업에서 내는 예외 자리."""


def test_step_callback_error_stops_before_next_step():
    events, callbacks = recorder()
    llm_client = llm()

    async def on_step(step: str) -> None:
        events.append(("step", step))
        if step == "analysis":
            raise Stop

    with pytest.raises(Stop):
        asyncio.run(analyze(llm_client=llm_client, callbacks=callbacks | {"on_step": on_step}))

    assert llm_client.calls == []


def test_cancel_deletes_started_files():
    async def scenario():
        client = FakeOcrClient(hang=True)
        events, callbacks = recorder()
        task = asyncio.create_task(analyze(client=client, callbacks=callbacks))
        await client.waiting.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        return client, events

    client, events = asyncio.run(scenario())

    assert events == [("start", 0), ("result_id", 0, "fake-1"), ("deleted", 0, "fake-1")]
    assert client.stored == set()


def test_delete_failure_is_reported_without_on_deleted():
    client = FakeOcrClient(PAGES, delete_failures=3)
    events, callbacks = recorder()

    # 실제 재시도 간격(1·2초)을 그대로 기다린다
    result = asyncio.run(analyze(FILES[:1], client=client, callbacks=callbacks))

    # 분석은 끝나지만 삭제를 알리지 않는다. BE 는 ocr_deleted_at 이 없으면 확인 단계로 넘기지 않는다
    assert result.error_code is None
    assert ("deleted", 0, "fake-1") not in events


def law_services(llm_client, searcher=None):
    hit = LawHit(
        LawArticle(
            "상가건물 임대차보호법",
            "10의4",
            "가상",
            "가상 본문",
            "2026-01-01",
            "https://x.invalid",
            "",
        ),
        1.0,
    )
    return LawServices(FakeEmbedder(), searcher or FakeLawSearcher({"": [hit]}), llm_client)


def law_llm(*lines):
    items = [
        {"page": 1, "line": line, "type": "unclear_scope", "laws": ["A1"], "phrase": "예고 없이"}
        for line in lines
    ]
    return FakeLlmClient(lambda system, user: json.dumps({"items": items}))


def analyze_with_laws(services, **kwargs):
    _, callbacks = recorder()
    return asyncio.run(
        analyze_contract(
            FILES[:1],
            client=FakeOcrClient(PAGES),
            detector=FakeDetector(),
            llm=kwargs.get("llm_client") or llm(**kwargs.get("llm_kwargs", {})),
            laws=services,
            **callbacks,
        )
    )


def test_without_law_services_there_are_no_judgments():
    _, callbacks = recorder()
    result = asyncio.run(analyze(FILES[:1], callbacks=callbacks))
    assert result.judgments is None
    assert result.law_check is None


def test_judgments_merge_rule_findings_and_law_judgment():
    findings = [{"rule_id": "R02", "page": 1, "line": 3, "confidence": 0.9}]

    result = analyze_with_laws(law_services(law_llm(4, 3)), llm_client=llm(findings=findings))

    assert [finding.rule_id for finding in result.findings] == ["R02"]
    assert result.law_check is None  # 옛 추가 확인 항목은 더 만들지 않는다
    assert result.judgments.status == "ok"
    verdicts = {(j.page_no, j.line_no): (j.verdict, j.rule_id) for j in result.judgments.items}
    assert verdicts == {
        (1, 2): ("ok", None),  # 월 차임 줄. 규칙도 법령 근거도 없다
        (1, 3): ("caution", "R02"),  # 규칙 판정이 먼저다
        (1, 4): ("check", None),  # 규칙이 못 찾은 줄에 법령 근거 인용
    }
    # 제목 줄은 판정 대상이 아니다
    assert (1, 1) not in verdicts


def test_law_failure_keeps_terms_and_findings():
    findings = [{"rule_id": "R02", "page": 1, "line": 3, "confidence": 0.9}]
    broken = law_services(law_llm(), FakeLawSearcher(error=RuntimeError()))

    result = analyze_with_laws(broken, llm_client=llm(findings=findings))

    assert result.error_code is None
    assert [finding.rule_id for finding in result.findings] == ["R02"]
    assert result.judgments.status == "failed"
    # 법령 근거 없이 R01–R08 판정은 남는다
    assert [(j.line_no, j.verdict, j.laws) for j in result.judgments.items] == [(3, "caution", ())]


def test_law_check_runs_while_rule_analysis_is_still_running():
    """법령 확인이 R01–R08 의 답을 기다리면 이 시험은 끝나지 않는다."""

    async def scenario():
        law_started = asyncio.Event()

        class Waiting:
            async def complete(self, system, user):
                await asyncio.wait_for(law_started.wait(), 2)
                key = "terms" if system == extract.SYSTEM_PROMPT else "findings"
                return json.dumps({key: {} if key == "terms" else []})

        class Marking(FakeEmbedder):
            async def embed(self, texts):
                law_started.set()
                return await super().embed(texts)

        _, callbacks = recorder()
        services = LawServices(Marking(), FakeLawSearcher(), law_llm())
        return await analyze_contract(
            FILES[:1],
            client=FakeOcrClient(PAGES),
            detector=FakeDetector(),
            llm=Waiting(),
            laws=services,
            **callbacks,
        )

    assert asyncio.run(scenario()).error_code is None


@pytest.mark.parametrize(
    "services",
    [
        law_services(law_llm(1, 3)),
        law_services(law_llm(), FakeLawSearcher(error=RuntimeError())),
    ],
    ids=["law_ok", "law_failed"],
)
def test_law_check_does_not_change_terms_or_findings(services):
    """같은 LLM 답이면 법령 확인을 켜도 조건과 R01–R08 결과가 같다 (SCRUM-236).

    실제 서비스의 답 흔들림과, 함께 쓰는 호출 한도로 생기는 실패는 이 시험이 보지 않는다.
    """
    kwargs = {
        "terms": {"monthly_rent": {"value": 2_700_000, "page": 1, "line": 2, "confidence": 0.95}},
        "findings": [{"rule_id": "R02", "page": 1, "line": 3, "confidence": 0.9}],
    }
    _, callbacks = recorder()
    off = asyncio.run(analyze(FILES[:1], llm_client=llm(**kwargs), callbacks=callbacks))

    on = analyze_with_laws(services, llm_client=llm(**kwargs))

    assert off.findings and off.terms["monthly_rent"].value == 2_700_000
    assert (on.error_code, on.terms, on.findings) == (off.error_code, off.terms, off.findings)
