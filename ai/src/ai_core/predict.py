"""추론. 백엔드는 이 모듈만 사용한다."""

import asyncio
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, field, replace
from functools import partial
from pathlib import Path

import joblib
import numpy as np

from ai_core.contract.clause_judge import (
    Judgments,
    group_by_clause,
    judge_clauses,
    merge_judgments,
)
from ai_core.contract.extract import ExtractionError, LlmClient, Term, extract_terms
from ai_core.contract.law_review import AdditionalCheck, LawCheck, LawServices, check_laws
from ai_core.contract.masking import MaskingError, mask_pages_with_detector
from ai_core.contract.ocr import OcrClient, OcrDocument, OcrError, run_ocr
from ai_core.contract.pii_detect import PiiDetector
from ai_core.contract.risk import Finding, RiskAnalysisError, analyze_risks
from ai_core.survival.contract import (
    REASON_MODEL_NOT_READY,
    SurvivalModel,
    SurvivalQuery,
    SurvivalResult,
)


def load_model(path: Path):
    return joblib.load(path)


def predict(model, features: list[list[float]]) -> list[int]:
    return [int(value) for value in model.predict(np.asarray(features, dtype=float))]


# ---------- 생존 진단 (M3, SCRUM-115) ----------


def load_survival_model(path: Path) -> SurvivalModel | None:
    """기준선 또는 생존 모델을 읽는다. 파일이 없으면 None (그래도 진단 API는 동작해야 한다)."""
    return joblib.load(path) if path.exists() else None


def predict_survival(model: SurvivalModel | None, query: SurvivalQuery) -> SurvivalResult:
    """12·24·36개월 생존확률. 입력이 잘못되면 ValueError (백엔드에서 422).

    모델이 없으면 확률 없이 available=False 를 돌려준다. 가짜 값을 만들지 않는다.
    """
    query.validate()
    if model is None:
        return SurvivalResult.unavailable(REASON_MODEL_NOT_READY)
    result = model.predict_survival(query)
    result.validate()
    return result


# ---------- 계약서 분석 (M5, SCRUM-202·226) ----------

FileStart = Callable[[int], Awaitable[None]]  # (파일 순서 0부터). OCR 요청 직전
FileNotify = Callable[[int, str], Awaitable[None]]  # (파일 순서 0부터, OCR 결과 ID)
StepNotify = Callable[[str], Awaitable[None]]  # A16 step: masking, analysis

# A16 error_code 가운데 마스킹·분석 단계에서 내는 값. OCR 단계는 OcrError 의 코드를 그대로 쓴다
ERROR_MASKING_FAILED = "masking_failed"
ERROR_ANALYSIS_FAILED = "analysis_failed"


@dataclass(frozen=True)
class ContractAnalysis:
    """계약서 한 건의 분석 결과. 실패하면 error_code 만 있고 terms·findings 는 비어 있다."""

    error_code: str | None
    terms: dict[str, Term] = field(default_factory=dict, repr=False)  # 9개 조건 키를 모두 담음
    findings: list[Finding] = field(default_factory=list, repr=False)
    # 특약별 판정 (SCRUM-268). 법령 검색을 넘기지 않았거나 분석이 실패하면 None
    judgments: Judgments | None = field(default=None, repr=False)
    # 옛 추가 확인 항목 (SCRUM-235). 판정으로 대체되어 더 만들지 않는다. BE 이전이 끝나면 지운다
    law_check: LawCheck | None = field(default=None, repr=False)

    @classmethod
    def failed(cls, code: str) -> "ContractAnalysis":
        return cls(error_code=code)


async def analyze_contract(
    files: Sequence[tuple[str, bytes]],
    *,
    client: OcrClient,
    detector: PiiDetector,
    llm: LlmClient,
    on_ocr_start: FileStart,
    on_result_id: FileNotify,
    on_deleted: FileNotify,
    on_step: StepNotify,
    laws: LawServices | None = None,
    legacy_law_check: bool = False,
) -> ContractAnalysis:
    """계약서 파일 (media_type, 내용) 목록을 OCR → 마스킹 → 조건 추출·위험 특약 순으로 분석한다.

    파일마다 `run_ocr` 를 부르므로 OCR 콜백은 파일 하나씩
    on_ocr_start(i) → on_result_id(i, id) → on_deleted(i, id) 순서로 불린다 (스펙 R7).
    - on_ocr_start: BE 는 ocr_started_at 을 저장한다. ID 를 받기 전에 종료되면 보관분은
      서비스의 24시간 자동 삭제에 남는다.
    - on_result_id: BE 는 파일 순서와 함께 ocr_result_id 를 곧바로 저장한다.
      컨테이너가 중간에 종료되면 BE 정리 작업이 이 ID 로 `OcrClient.delete` 를 부른다.
    - on_deleted: 보관분 삭제에 성공했을 때만 불린다. BE 는 ocr_deleted_at 을 저장한다.
    - on_step: 마스킹과 분석을 시작하기 전에 부른다. BE 는 step 을 바꾸고, 작업이 취소됐으면 예외를
      내서 다음 단계로 가지 않게 한다. 그 예외는 그대로 전달한다.

    한 파일이 실패하면 남은 파일은 시작하지 않는다. 시작된 파일의 보관분은 성공·실패·취소 모두
    `run_ocr` 가 지운다. 마스킹에 실패하면 LLM 에 보내지 않는다 (스펙 R6). 실패는 error_code 로
    돌려주고, 취소는 그대로 전달한다. 결과와 오류에는 계약서 원문을 로그로 남기지 않는다.

    laws 를 넘기면 특약별 법령 판정을 조건 추출·특약 분석과 동시에 실행하고, R01–R08 결과와 합쳐
    `judgments` 로 낸다. 법령 판정이 실패해도 분석은 성공이고 `judgments.status` 가 failed 이며
    R01–R08 판정은 법령 근거 없이 들어 있다. 넘기지 않으면 `judgments` 는 None 이다.
    옛 추가 확인 항목(`law_check`)은 더 만들지 않는다. 옛 평가 도구(`law_review_eval`)만
    `legacy_law_check=True` 로 켠다(이때 `judgments` 는 만들지 않는다).
    BE 이전과 평가 개편이 끝나면 지운다.
    """
    documents: list[OcrDocument] = []
    for index, (media_type, data) in enumerate(files):
        await on_ocr_start(index)
        try:
            run = await run_ocr(
                client,
                data,
                media_type,
                on_result_id=partial(on_result_id, index),
                on_deleted=partial(on_deleted, index),
            )
        except OcrError as error:
            return ContractAnalysis.failed(error.code)
        documents.append(run.document)

    await on_step("masking")
    try:
        for document in documents:
            document.validate()
        pages = [page.lines for document in documents for page in document.pages]
        masked = await mask_pages_with_detector(pages, detector)
    except (MaskingError, ValueError):
        return ContractAnalysis.failed(ERROR_MASKING_FAILED)

    await on_step("analysis")
    try:
        # 둘 중 하나가 실패하면 다른 하나도 취소한다.
        async with asyncio.TaskGroup() as group:
            terms = group.create_task(extract_terms(masked, llm))
            findings = group.create_task(analyze_risks(masked, llm))
            judge_task = (
                group.create_task(judge_clauses(masked, laws))
                if laws is not None and not legacy_law_check
                else None
            )
            law_task = (
                group.create_task(check_laws(masked, laws))
                if laws is not None and legacy_law_check
                else None
            )
    except ExceptionGroup as group_error:
        if group_error.subgroup((ExtractionError, RiskAnalysisError)) is None:
            raise
        return ContractAnalysis.failed(ERROR_ANALYSIS_FAILED)
    # 줄마다 나온 판정을 특약(조항) 하나에 하나로 묶는다. 개수가 줄 수로 부풀지 않게 한다
    judgments = (
        None
        if judge_task is None
        else group_by_clause(masked, merge_judgments(findings.result(), judge_task.result()))
    )
    law_check = None if law_task is None else _without(law_task.result(), findings.result())
    return ContractAnalysis(
        error_code=None,
        terms=terms.result(),
        findings=findings.result(),
        judgments=judgments,
        law_check=law_check,
    )


def _without(check: LawCheck, findings: Sequence[Finding]) -> LawCheck:
    """R01–R08 이 찾은 줄의 추가 확인 항목을 뺀다. 같은 줄의 다른 문제도 함께 빠진다."""
    covered = {(finding.page_no, finding.line_no) for finding in findings}
    items: tuple[AdditionalCheck, ...] = tuple(
        item for item in check.items if (item.page_no, item.line_no) not in covered
    )
    return replace(check, items=items)
