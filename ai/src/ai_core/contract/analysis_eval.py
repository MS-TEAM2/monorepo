"""계약서 분석 평가 (SCRUM-141): 마스킹 누락률, 위험 특약 재현율·정밀도, 조건 추출 정확도.

흐름은 서비스와 같다: PDF → OCR → 마스킹(규칙 + PII 탐지) → 위험 특약 분석·조건 추출.
PDF 를 쓰므로 촬영본에서의 성능은 이 수치에 들어 있지 않다.

입력(SCRUM-135 가상 계약서, ai/data/contract_eval): contracts.csv(contract_id, split),
pdf/<id>.pdf, pii.csv(pii_type, fake_value), findings.csv(rule_id, evidence_text),
terms.csv(term_key, value).
고른 split 의 행만 읽어 둔다. eval 은 설정을 고정한 뒤에 돌린다. 그래서 --frozen 과 커밋하지 않은
변경이 없는 작업 트리를 요구하고, 계약서별 내용(--details)을 내보내지 않으며, 이미 있는 결과 파일을
덮어쓰지 않는다.

특약 채점:
- 규칙 ID 가 같고 찾은 줄이 정답 근거 문장과 겹치면 맞은 것이다(`lines_match`).
  쪽 번호는 보지 않는다.
- 정답 하나는 한 번만 센다. 이미 맞힌 정답의 다른 줄(문장이 여러 줄로 나뉜 경우)은 duplicates 로
  따로 세고 정밀도에서 뺀다. 문장의 마지막 줄이 너무 짧아(MIN_LINE_CHARS 미만) 겹침을 볼 수
  없으면, 같은 규칙으로 그 정답에 이은 바로 앞줄(같은 쪽)이 있고 짧은 줄이 정답 문장의 끝과 같을
  때만 duplicates 로 센다. 이런 줄만으로는 맞힌 것이 되지 않는다.
- OCR·마스킹·분석이 실패한 계약서의 정답은 놓친 것으로 센다 (재현율을 높게 보고하지 않는 쪽).

조건 추출 채점 (항목마다 따로):
- accuracy = 맞힌 수 / 정답에 값이 있는 수. 틀린 값(wrong)과 비운 값(blank)은 따로 센다.
  정답에 값이 있으면 근거 규칙 때문에 원래 채울 수 없는 것(예: "월 차임 2개월분" 위약금)도 분모에
  넣는다.
- 정답이 빈 항목은 비워 둔 수(kept_blank)와 값을 채운 수(filled_when_blank)를 따로 센다.
- 중도해지는 네 칸을 각각 채점한다. 원상복구 범위는 설명 글이라 정확도에 넣지 않고 채운 수만
  센다. 원상복구 비용은 다른 항목처럼 센다.
- 정답표의 management_fee_vat_included 는 백엔드에 항목이 없어 채점하지 않는다.
- OCR·마스킹·추출이 실패하면 값이 있는 정답은 비운 것으로 세고, 빈 정답은 어느 쪽에도 넣지
  않는다. 추출과 특약 분석의 실패는 서로 영향을 주지 않는다.

마스킹 채점은 `mask_eval` 과 같다. OCR 이 정답 개인정보를 다르게 읽으면 누락으로 세지 못하므로,
마스킹 전 OCR 글에서 찾지 못한 정답 수(not_in_ocr)를 함께 낸다.

실행 (가상 계약서만 Azure 로 보낸다. AZURE_DOCINTEL_ENDPOINT·AZURE_LANGUAGE_ENDPOINT·
AZURE_OPENAI_ENDPOINT·AZURE_OPENAI_DEPLOYMENT 가 필요하다):
    uv run python -m ai_core.contract.analysis_eval --split dev [--details dev_details.json]
"""

import argparse
import asyncio
import csv
import hashlib
import json
import math
import os
import subprocess
import sys
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any

from ai_core.contract import extract, llm_azure, ocr_azure, pii_detect, risk
from ai_core.contract.extract import LlmClient
from ai_core.contract.mask_eval import EvalCase, PiiItem, compact_pii, score_masking
from ai_core.contract.masking import MaskedContract, MaskingError, mask_pages_with_detector
from ai_core.contract.ocr import OcrClient, OcrError, run_ocr
from ai_core.contract.pii_detect import PiiDetector
from ai_core.contract.synth import RULE_IDS

SPLITS = ("dev", "eval")

# 줄이 정답 문장과 겹친다고 보는 기준. dev 에서 확인하고 eval 전에 고정한다
MIN_OVERLAP_CHARS = 8  # 이만큼 이어서 같아야 한다 (짧은 쪽이 이보다 짧으면 그 길이)
MIN_OVERLAP_RATIO = 0.6  # 짧은 쪽 글자 수에 대한 비율
MIN_LINE_CHARS = 4  # 이보다 짧은 줄은 어느 문장인지 알 수 없어 맞은 것으로 보지 않는다

UNSCORED_TERM_KEYS = ("management_fee_vat_included",)  # 정답표에만 있는 항목
OBJECT_FIELDS = {
    "early_termination": (
        "allowed",
        "penalty_amount",
        "notice_months",
        "penalty_covers_remaining_rent",
    ),
    "restoration": ("scope", "estimated_cost"),
}
TEXT_FIELD = "restoration.scope"  # 설명 글. 정확도를 매기지 않는다


@dataclass(frozen=True)
class GoldFinding:
    rule_id: str
    evidence_text: str = field(repr=False)


@dataclass(frozen=True)
class Contract:
    contract_id: str
    pdf: bytes = field(repr=False)
    pii: tuple[PiiItem, ...] = field(repr=False)
    findings: tuple[GoldFinding, ...] = field(repr=False)
    terms: dict[str, Any] = field(repr=False)  # TERM_KEYS 모두. 빈 정답은 None


@dataclass(frozen=True)
class Outcome:
    """계약서 하나를 돌린 결과.

    error 는 OCR·마스킹·특약 분석의 실패다. OCR·마스킹이 실패하면 그 뒤의 값은 없다.
    terms 가 None 이면 추출 결과가 없다.
    """

    contract: Contract
    pages: tuple[tuple[str, ...], ...] | None = field(default=None, repr=False)  # 마스킹 전
    masked: MaskedContract | MaskingError | None = field(default=None, repr=False)
    findings: tuple[risk.Finding, ...] = field(default=(), repr=False)
    error: str | None = None  # "ocr:<코드>", "masking:<코드>", "analysis:<코드>"
    ocr_deleted: bool = True
    terms: dict[str, extract.Term] | None = field(default=None, repr=False)
    terms_error: str | None = None  # "extraction:<코드>"


# ---------- 읽기 ----------


def _rows(path: Path, ids: set[str]) -> list[dict[str, str]]:
    """ids 에 속한 행만 남긴다. 다른 split 의 행은 보관하지도 검사하지도 않는다."""
    with path.open(encoding="utf-8-sig", newline="") as file:
        return [row for row in csv.DictReader(file) if row["contract_id"] in ids]


def _gold_value(key: str, raw: str) -> Any:
    """정답 칸의 글을 값으로 바꾼다. 오류 메시지에는 값을 넣지 않는다."""
    text = raw.strip()
    if text in ("", "null"):
        return None
    if key in ("start_date", "end_date"):
        return text
    try:
        value = json.loads(text)
    except ValueError:
        raise ValueError(f"terms.csv 의 값을 읽을 수 없습니다: {key}") from None
    if key in OBJECT_FIELDS and (
        not isinstance(value, dict) or set(value) != set(OBJECT_FIELDS[key])
    ):
        raise ValueError(f"terms.csv 의 객체 칸이 다릅니다: {key}")
    return value


def load_contracts(root: Path, split: str) -> list[Contract]:
    """오류 메시지에는 계약서 내용을 넣지 않는다."""
    if split not in SPLITS:
        raise ValueError(f"split 이 아닙니다: {split}")
    with (root / "contracts.csv").open(encoding="utf-8-sig", newline="") as file:
        ids = sorted(r["contract_id"] for r in csv.DictReader(file) if r["split"] == split)
    if not ids:
        raise ValueError(f"{split} 계약서가 없습니다")
    pii: dict[str, list[PiiItem]] = {i: [] for i in ids}
    for row in _rows(root / "pii.csv", set(ids)):
        item = PiiItem(row["pii_type"], row["fake_value"])
        item.validate()
        pii[row["contract_id"]].append(item)
    findings: dict[str, list[GoldFinding]] = {i: [] for i in ids}
    for row in _rows(root / "findings.csv", set(ids)):
        if row["rule_id"] not in RULE_IDS or not _compact(row["evidence_text"]):
            raise ValueError("findings.csv 의 규칙 ID 나 근거 문장이 잘못됐습니다")
        findings[row["contract_id"]].append(GoldFinding(row["rule_id"], row["evidence_text"]))
    terms: dict[str, dict[str, Any]] = {i: {} for i in ids}
    for row in _rows(root / "terms.csv", set(ids)):
        key = row["term_key"]
        if key in UNSCORED_TERM_KEYS:
            continue
        if key not in extract.TERM_KEYS or key in terms[row["contract_id"]]:
            raise ValueError("terms.csv 의 항목이 잘못됐거나 겹칩니다")
        terms[row["contract_id"]][key] = _gold_value(key, row["value"])
    if any(len(found) != len(extract.TERM_KEYS) for found in terms.values()):
        raise ValueError("terms.csv 에 빠진 항목이 있습니다")
    return [
        Contract(
            i,
            (root / "pdf" / f"{i}.pdf").read_bytes(),
            tuple(pii[i]),
            tuple(findings[i]),
            terms[i],
        )
        for i in ids
    ]


def data_sha256(contracts: Sequence[Contract]) -> str:
    """평가에 쓴 PDF 와 정답의 지문. 데이터 버전을 가리킨다."""
    digest = hashlib.sha256()
    for c in contracts:
        parts = [
            c.contract_id,
            hashlib.sha256(c.pdf).hexdigest(),
            *sorted(f"{p.kind}\t{p.value}" for p in c.pii),
            *sorted(f"{f.rule_id}\t{f.evidence_text}" for f in c.findings),
            json.dumps(c.terms, ensure_ascii=False, sort_keys=True),
        ]
        digest.update(json.dumps(parts, ensure_ascii=False).encode())
    return digest.hexdigest()


# ---------- 실행 ----------


async def _ignore(result_id: str) -> None:
    return None


async def run_contract(
    contract: Contract, ocr: OcrClient, detector: PiiDetector, llm: LlmClient
) -> Outcome:
    try:
        read = await run_ocr(
            ocr, contract.pdf, "application/pdf", on_result_id=_ignore, on_deleted=_ignore
        )
    except OcrError as error:
        return Outcome(contract, error=f"ocr:{error.code}")
    pages = tuple(page.lines for page in read.document.pages)
    try:
        masked = await mask_pages_with_detector(pages, detector)
    except MaskingError as error:
        return Outcome(
            contract, pages, error, error=f"masking:{error.code}", ocr_deleted=read.deleted
        )
    found: Sequence[risk.Finding] = ()
    risk_error = None
    try:
        found = await risk.analyze_risks(masked, llm)
    except risk.RiskAnalysisError as error:
        risk_error = f"analysis:{error.code}"
    terms, terms_error = None, None
    try:
        terms = await extract.extract_terms(masked, llm)
    except extract.ExtractionError as error:
        terms_error = f"extraction:{error.code}"
    return Outcome(
        contract,
        pages,
        masked,
        tuple(found),
        error=risk_error,
        ocr_deleted=read.deleted,
        terms=terms,
        terms_error=terms_error,
    )


# ---------- 채점 ----------


def _compact(value: str) -> str:
    """글자와 숫자만 남긴다. OCR 의 띄어쓰기·문장 부호 차이를 무시한다."""
    return "".join(ch for ch in value if ch.isalnum())


def _overlap(line: str, gold: str) -> int:
    """맞은 것으로 볼 만큼 겹치면 이어서 같은 글자 수, 아니면 0."""
    a, b = _compact(line), _compact(gold)
    shorter = min(len(a), len(b))
    if shorter < MIN_LINE_CHARS:
        return 0
    size = SequenceMatcher(None, a, b, autojunk=False).find_longest_match().size
    needed = max(min(MIN_OVERLAP_CHARS, shorter), math.ceil(MIN_OVERLAP_RATIO * shorter))
    return size if size >= needed else 0


def lines_match(line: str, gold: str) -> bool:
    return _overlap(line, gold) > 0


@dataclass(frozen=True)
class Match:
    matched: tuple[GoldFinding, ...]
    missed: tuple[GoldFinding, ...]
    wrong: tuple[risk.Finding, ...]
    duplicates: int


def _is_short_tail(line: str, gold: str) -> bool:
    fragment = _compact(line)
    return 0 < len(fragment) < MIN_LINE_CHARS and _compact(gold).endswith(fragment)


def match_findings(gold: Sequence[GoldFinding], predicted: Sequence[risk.Finding]) -> Match:
    taken: set[int] = set()
    wrong: list[risk.Finding] = []
    duplicates = 0
    linked: dict[tuple[str, int, int], int] = {}  # (규칙, 쪽, 줄) → 그 줄이 이어진 정답
    for finding in sorted(predicted, key=lambda f: (f.page_no, f.line_no)):
        here = (finding.rule_id, finding.page_no, finding.line_no)
        overlaps = {
            index: size
            for index, item in enumerate(gold)
            if item.rule_id == finding.rule_id
            and (size := _overlap(finding.evidence_text, item.evidence_text))
        }
        free = [index for index in overlaps if index not in taken]
        before = linked.get((finding.rule_id, finding.page_no, finding.line_no - 1))
        if free:
            linked[here] = max(free, key=overlaps.__getitem__)
            taken.add(linked[here])
        elif overlaps:
            linked[here] = max(overlaps, key=overlaps.__getitem__)
            duplicates += 1
        elif before is not None and _is_short_tail(
            finding.evidence_text, gold[before].evidence_text
        ):
            duplicates += 1
        else:
            wrong.append(finding)
    return Match(
        tuple(item for index, item in enumerate(gold) if index in taken),
        tuple(item for index, item in enumerate(gold) if index not in taken),
        tuple(wrong),
        duplicates,
    )


def _ratio(part: int, whole: int) -> float | None:
    return part / whole if whole else None


def _counts(tp: int, fp: int, fn: int) -> dict[str, Any]:
    return {
        "gold": tp + fn,
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "recall": _ratio(tp, tp + fn),
        "precision": _ratio(tp, tp + fp),
    }


def score_risks(outcomes: Sequence[Outcome]) -> dict[str, Any]:
    matches = [match_findings(o.contract.findings, o.findings) for o in outcomes]
    by_rule = {
        rule: _counts(
            sum(f.rule_id == rule for m in matches for f in m.matched),
            sum(f.rule_id == rule for m in matches for f in m.wrong),
            sum(f.rule_id == rule for m in matches for f in m.missed),
        )
        for rule in RULE_IDS
    }
    total = _counts(*(sum(c[key] for c in by_rule.values()) for key in ("tp", "fp", "fn")))
    return {**total, "duplicates": sum(m.duplicates for m in matches), "by_rule": by_rule}


def score_pii(outcomes: Sequence[Outcome]) -> dict[str, Any]:
    """OCR 이 실패한 계약서는 마스킹할 글이 없어 뺀다."""
    read = [o for o in outcomes if o.pages is not None]
    metrics = score_masking(
        [EvalCase(o.pages, o.contract.pii) for o in read], [o.masked for o in read]
    )
    not_in_ocr = 0
    for outcome in read:
        if isinstance(outcome.masked, MaskingError):
            continue
        # 누락 판정과 같은 비교를 써야 누락으로 셀 수 없는 정답이 빠짐없이 여기에 잡힌다
        text = compact_pii("".join(line for page in outcome.pages for line in page))
        not_in_ocr += sum(compact_pii(item.value) not in text for item in outcome.contract.pii)
    return {**metrics, "not_in_ocr": not_in_ocr}


def _flatten(values: dict[str, Any]) -> dict[str, Any]:
    """채점 단위로 편다. 객체 항목은 칸마다 하나이고, 객체가 없으면 모든 칸이 None 이다."""
    flat: dict[str, Any] = {}
    for key in extract.TERM_KEYS:
        if key in OBJECT_FIELDS:
            inner = values.get(key) or {}
            flat.update({f"{key}.{name}": inner.get(name) for name in OBJECT_FIELDS[key]})
        else:
            flat[key] = values.get(key)
    return flat


FIELDS = tuple(_flatten({}))


def same_value(gold: Any, predicted: Any) -> bool:
    """형식까지 같아야 한다. True 와 1 은 다르다. 숫자는 정수·실수 표기 차이를 무시한다."""
    if isinstance(gold, bool) or isinstance(predicted, bool):
        return gold is predicted
    if isinstance(gold, int | float) and isinstance(predicted, int | float):
        return math.isclose(gold, predicted, rel_tol=0, abs_tol=1e-9)
    return type(gold) is type(predicted) and gold == predicted


def _predicted(outcome: Outcome) -> dict[str, Any] | None:
    if outcome.terms is None:
        return None
    return _flatten({key: term.value for key, term in outcome.terms.items()})


def score_terms(outcomes: Sequence[Outcome]) -> dict[str, Any]:
    names = ("gold", "correct", "wrong", "blank", "gold_blank", "kept_blank", "filled_when_blank")
    counts = {name: dict.fromkeys(names, 0) for name in FIELDS if name != TEXT_FIELD}
    text = {"gold": 0, "filled": 0, "gold_blank": 0, "filled_when_blank": 0}
    for outcome in outcomes:
        gold, predicted = _flatten(outcome.contract.terms), _predicted(outcome)
        for name in FIELDS:
            answer, value = gold[name], None if predicted is None else predicted[name]
            if name == TEXT_FIELD:
                text["gold" if answer is not None else "gold_blank"] += 1
                if value is not None:
                    text["filled" if answer is not None else "filled_when_blank"] += 1
                continue
            row = counts[name]
            if answer is None:
                row["gold_blank"] += 1
                if predicted is not None:  # 실패해서 빈 것은 잘 비운 것으로 치지 않는다
                    row["kept_blank" if value is None else "filled_when_blank"] += 1
                continue
            row["gold"] += 1
            if value is None:
                row["blank"] += 1
            else:
                row["correct" if same_value(answer, value) else "wrong"] += 1
    fields = {
        name: {**row, "accuracy": _ratio(row["correct"], row["gold"])}
        for name, row in counts.items()
    }
    return {"fields": fields, "unscored_text": {TEXT_FIELD: text}}


def term_mistakes(outcome: Outcome) -> list[dict[str, Any]]:
    gold, predicted = _flatten(outcome.contract.terms), _predicted(outcome)
    if predicted is None:
        return []
    mistakes = []
    for name in FIELDS:
        answer, value = gold[name], predicted[name]
        if name == TEXT_FIELD or (answer is None and value is None):
            continue
        if answer is not None and value is not None and same_value(answer, value):
            continue
        term = outcome.terms[name.split(".")[0]]
        mistakes.append(
            {
                "field": name,
                "gold": answer,
                "predicted": value,
                "evidence_text": term.evidence.text if term.evidence else None,
                "confidence": term.confidence,
            }
        )
    return mistakes


def report(outcomes: Sequence[Outcome]) -> dict[str, Any]:
    """개수와 비율만 담는다. 계약서 ID·문장·개인정보 값은 넣지 않는다."""
    failed: dict[str, int] = {}
    for outcome in outcomes:
        for error in (outcome.error, outcome.terms_error):
            if error:
                failed[error] = failed.get(error, 0) + 1
    return {
        "documents": len(outcomes),
        "failures": failed,
        "ocr_not_deleted": sum(not o.ocr_deleted for o in outcomes),
        "masking": score_pii(outcomes),
        "risks": score_risks(outcomes),
        "terms": score_terms(outcomes),
    }


def details(outcomes: Sequence[Outcome]) -> list[dict[str, Any]]:
    """dev 를 고칠 때 보는 계약서별 틀린 곳. 개인정보 값은 넣지 않는다."""
    result = []
    for outcome in outcomes:
        match = match_findings(outcome.contract.findings, outcome.findings)
        result.append(
            {
                "contract_id": outcome.contract.contract_id,
                "error": outcome.error,
                "terms_error": outcome.terms_error,
                "wrong_terms": term_mistakes(outcome),
                "missed": [
                    {"rule_id": f.rule_id, "evidence_text": f.evidence_text} for f in match.missed
                ],
                "wrong": [
                    {
                        "rule_id": f.rule_id,
                        "page": f.page_no,
                        "line": f.line_no,
                        "text": f.evidence_text,
                        "confidence": f.confidence,
                    }
                    for f in match.wrong
                ],
            }
        )
    return result


# ---------- 명령 ----------


def _git(*args: str) -> str:
    return subprocess.run(
        ["git", *args], cwd=Path(__file__).parent, capture_output=True, text=True, check=True
    ).stdout.strip()


def run_settings(split: str, contracts: Sequence[Contract], deployment: str) -> dict[str, Any]:
    return {
        "ticket": "SCRUM-141",
        "run_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "split": split,
        "data_sha256": data_sha256(contracts),
        "input": "pdf-ocr",
        "git_commit": _git("rev-parse", "HEAD"),
        "uncommitted_changes": bool(_git("status", "--porcelain")),
        "deployment": deployment,
        "risk_prompt_sha256": hashlib.sha256(risk.SYSTEM_PROMPT.encode()).hexdigest(),
        "risk_min_confidence": risk.MIN_CONFIDENCE,
        "extract_prompt_sha256": hashlib.sha256(extract.SYSTEM_PROMPT.encode()).hexdigest(),
        "extract_low_confidence": extract.LOW_CONFIDENCE,
        "match_min_overlap_chars": MIN_OVERLAP_CHARS,
        "match_min_overlap_ratio": MIN_OVERLAP_RATIO,
    }


async def _run_azure(contracts: Sequence[Contract], env: dict[str, str]) -> list[Outcome]:
    from azure.identity.aio import DefaultAzureCredential

    async with DefaultAzureCredential() as credential:
        async with (
            ocr_azure.AzureOcrClient(env[ocr_azure.ENDPOINT_ENV], credential) as ocr,
            pii_detect.AzurePiiDetector(env[pii_detect.ENDPOINT_ENV], credential) as detector,
            llm_azure.AzureOpenAiClient(
                env[llm_azure.ENDPOINT_ENV], env[llm_azure.DEPLOYMENT_ENV], credential
            ) as llm,
        ):
            # 계약서는 하나씩 차례로 보낸다 (PII 탐지 무료 등급·LLM 배포의 한도)
            return [await run_contract(c, ocr, detector, llm) for c in contracts]


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="계약서 분석 평가 (가상 계약서만)")
    parser.add_argument("--split", choices=SPLITS, default="dev")
    parser.add_argument("--data", type=Path, default=Path("ai/data/contract_eval"))
    parser.add_argument("--out", type=Path, help="기본: ai/artifacts/contract_<split>.json")
    parser.add_argument("--details", type=Path, help="dev 전용: 계약서별 틀린 곳을 쓴다")
    parser.add_argument("--frozen", action="store_true", help="eval: 설정을 고정했음을 확인")
    args = parser.parse_args(argv)
    out = args.out or Path(f"ai/artifacts/contract_{args.split}.json")

    # 데이터를 읽거나 Azure 를 부르기 전에 막는다
    if args.split == "eval":
        if not args.frozen:
            parser.error("eval 은 설정을 고정한 뒤 --frozen 을 붙여 돌립니다")
        if args.details is not None:
            parser.error("eval 은 계약서별 내용을 내보내지 않습니다")
        if out.exists():
            parser.error(f"이미 있는 eval 결과는 덮어쓰지 않습니다: {out}")
        if _git("status", "--porcelain"):
            parser.error("eval 은 커밋하지 않은 변경이 없어야 합니다")
    names = (
        ocr_azure.ENDPOINT_ENV,
        pii_detect.ENDPOINT_ENV,
        llm_azure.ENDPOINT_ENV,
        llm_azure.DEPLOYMENT_ENV,
    )
    env = {name: os.environ.get(name, "").strip() for name in names}
    if missing := [name for name, value in env.items() if not value]:
        print(f"환경 변수가 없습니다: {', '.join(missing)}", file=sys.stderr)
        return 2

    contracts = load_contracts(args.data, args.split)
    settings = run_settings(args.split, contracts, env[llm_azure.DEPLOYMENT_ENV])
    outcomes = asyncio.run(_run_azure(contracts, env))
    text = json.dumps({"settings": settings, **report(outcomes)}, ensure_ascii=False, indent=2)
    print(text)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text + "\n", encoding="utf-8")
    if args.details is not None:
        args.details.write_text(
            json.dumps(details(outcomes), ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
