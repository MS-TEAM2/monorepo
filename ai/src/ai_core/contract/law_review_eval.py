"""R01–R08 밖 `추가 확인 항목` 평가 (SCRUM-236, 스펙 R14).

서비스의 `analyze_contract` 를 법령 확인을 켠 채 부른다. 입력은 직접 쓴 가상 조항의 글이라 OCR 은
가짜 클라이언트로 대신하고, 개인정보가 없어 PII 탐지는 하지 않는다 (규칙 마스킹은 그대로 거친다).
따라서 OCR·PII 탐지의 오류와 시간은 이 수치에 들어 있지 않다.

입력(ai/data/law_review_eval/clauses.csv, 커밋하지 않음): contract_id, line_no, clause_id,
label(positive/negative), text, topic, articles("법령명|조문번호" 를 ; 로 잇는다. positive 만).
positive 는 추가 확인 항목으로 나와야 하는 줄, negative 는 나오면 안 되는 줄이다.

채점 (분석이 성공하고 법령 확인이 ok 인 실행만):
- positive: 항목이 나오면 맞은 것(hit)이다. 그중 인용에 인정 조문이 하나라도 있으면
  hit_expected_law 다. R01–R08 이 같은 줄을 잡으면 항목이 빠지므로 covered_by_rules 로 따로 세고,
  법령 확인이 그 줄을 골랐는지는 알 수 없다. 둘 다 아니면 missed 다.
- negative: 항목이 나오면 잘못 낸 것(false_items)이다.
- precision = hit / (hit + false_items), recall = hit / (positive - covered_by_rules).
- 분석 실패(core_failed)와 법령 확인 실패(law_failed)는 품질에 넣지 않고 횟수만 센다.

검색 관련도는 LLM 판단 없이 따로 센다: positive 줄의 검색 상위 결과에 인정 조문이 있는지(in_top),
그 줄의 후보 가운데 글자 수 상한 안에서 프롬프트에 들어간 것에 있는지(in_prompt). 인정 조문 밖의
검색 결과가 관련 없다는 뜻은 아니며, negative 줄의 관련도는 재지 않는다.

조항별 결과는 내보내지 않는다. 평가 자료를 보고 프롬프트나 검색 설정을 맞추지 않기 위해서다.
결과를 보고 설정을 바꾸면 이 자료는 더는 평가 자료가 아니다.

실행 (AZURE_OPENAI_ENDPOINT·AZURE_OPENAI_DEPLOYMENT·AZURE_OPENAI_EMBEDDING_DEPLOYMENT·
AZURE_SEARCH_ENDPOINT·AZURE_SEARCH_INDEX 가 필요하다):
    uv run python -m ai_core.contract.law_review_eval --frozen
"""

import argparse
import asyncio
import csv
import hashlib
import json
import logging
import os
import subprocess
import sys
from collections import Counter
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from ai_core.contract import law_review, law_search, law_search_azure, llm_azure, risk
from ai_core.contract.extract import LlmClient
from ai_core.contract.law_review import STATUS_OK, LawServices
from ai_core.contract.masking import mask_pages_with_detector
from ai_core.contract.ocr import OcrPage
from ai_core.contract.ocr_fake import FakeOcrClient
from ai_core.predict import ContractAnalysis, analyze_contract

LABELS = ("positive", "negative")
REPEATS = 3
# 배포 한도가 분당 10,000 토큰이라, 1쪽 분석(약 9,400 토큰) 사이를 이만큼 띄운다
GAP_SECONDS = 90.0

Article = tuple[str, str]  # (법령명, 조문번호)


@dataclass(frozen=True)
class GoldClause:
    clause_id: str
    line_no: int
    positive: bool
    text: str
    articles: frozenset[Article]


@dataclass(frozen=True)
class Contract:
    contract_id: str
    clauses: tuple[GoldClause, ...]  # 줄 순서

    @property
    def lines(self) -> tuple[str, ...]:
        return tuple(clause.text for clause in self.clauses)


def load_contracts(path: Path) -> list[Contract]:
    """잘못된 정답표는 Azure 를 부르기 전에 ValueError 로 막는다."""
    with path.open(encoding="utf-8", newline="") as file:
        rows = list(csv.DictReader(file))
    grouped: dict[str, list[GoldClause]] = {}
    for row in rows:
        label, text = row["label"], row["text"].strip()
        articles = frozenset(
            (name, number)
            for name, _, number in (ref.partition("|") for ref in row["articles"].split(";") if ref)
        )
        if label not in LABELS or not text:
            raise ValueError(f"label 또는 text 오류: {row['clause_id']}")
        if bool(articles) != (label == "positive") or any(not all(a) for a in articles):
            raise ValueError(f"인정 조문은 positive 에만, 빠짐없이 적습니다: {row['clause_id']}")
        grouped.setdefault(row["contract_id"], []).append(
            GoldClause(row["clause_id"], int(row["line_no"]), label == "positive", text, articles)
        )
    if len({row["clause_id"] for row in rows}) != len(rows) or not rows:
        raise ValueError("조항이 없거나 clause_id 가 겹칩니다")
    contracts = []
    for contract_id, clauses in sorted(grouped.items()):
        clauses.sort(key=lambda clause: clause.line_no)
        if [clause.line_no for clause in clauses] != list(range(1, len(clauses) + 1)):
            raise ValueError(f"line_no 는 1부터 이어져야 합니다: {contract_id}")
        contracts.append(Contract(contract_id, tuple(clauses)))
    return contracts


class _NoPiiDetector:
    async def detect(self, texts: Sequence[str]) -> list[list[Any]]:
        return [[] for _ in texts]


async def _ignore(*args: object) -> None:
    return None


async def run_contract(contract: Contract, llm: LlmClient, laws: LawServices) -> ContractAnalysis:
    return await analyze_contract(
        [("application/pdf", b"synthetic")],
        client=FakeOcrClient((OcrPage(1, contract.lines, 1.0),)),
        detector=_NoPiiDetector(),
        llm=llm,
        laws=laws,
        legacy_law_check=True,
        on_ocr_start=_ignore,
        on_result_id=_ignore,
        on_deleted=_ignore,
        on_step=_ignore,
    )


async def retrieval_counts(contracts: Sequence[Contract], laws: LawServices) -> dict[str, int]:
    """positive 줄의 인정 조문이 검색 결과와 프롬프트에 들어갔는지. LLM 판단은 부르지 않는다."""
    counts = Counter(positive=0, in_top=0, in_prompt=0)
    for contract in contracts:
        masked = await mask_pages_with_detector((contract.lines,), _NoPiiDetector())
        results = await law_search.search_laws(masked, laws.embedder, laws.searcher)
        chosen = {(a.law_name, a.article_no) for a in law_review.select_articles(results)}
        candidates: dict[int, set[Article]] = {
            line: {(hit.article.law_name, hit.article.article_no) for hit in result.hits}
            for result in results
            for _, line in result.clause.positions
        }
        for clause in contract.clauses:
            if not clause.positive:
                continue
            found = candidates.get(clause.line_no, set())
            counts["positive"] += 1
            counts["in_top"] += bool(clause.articles & found)
            counts["in_prompt"] += bool(clause.articles & found & chosen)
    return dict(counts)


COUNT_KEYS = (
    "positive",
    "negative",
    "hit",
    "hit_expected_law",
    "covered_by_rules",
    "missed",
    "false_items",
    "rule_lines_on_negative",
)


def score_one(contract: Contract, result: ContractAnalysis) -> dict[str, int]:
    """성공한 실행 하나의 개수."""
    assert result.law_check is not None and result.law_check.status == STATUS_OK
    items = {item.line_no: item for item in result.law_check.items}
    ruled = {finding.line_no for finding in result.findings}
    counts = Counter(dict.fromkeys(COUNT_KEYS, 0))
    for clause in contract.clauses:
        item = items.get(clause.line_no)
        if clause.positive:
            counts["positive"] += 1
            if item is not None:
                counts["hit"] += 1
                cited = {(law.law_name, law.article_no) for law in item.laws}
                counts["hit_expected_law"] += bool(cited & clause.articles)
            elif clause.line_no in ruled:
                counts["covered_by_rules"] += 1
            else:
                counts["missed"] += 1
        else:
            counts["negative"] += 1
            counts["false_items"] += item is not None
            counts["rule_lines_on_negative"] += clause.line_no in ruled
    return dict(counts)


def summarize(runs: Sequence[tuple[Contract, ContractAnalysis]]) -> dict[str, Any]:
    total = Counter(dict.fromkeys(COUNT_KEYS, 0))
    core_failed = law_failed = 0
    for contract, result in runs:
        if result.error_code is not None:
            core_failed += 1
        elif result.law_check is None or result.law_check.status != STATUS_OK:
            law_failed += 1
        else:
            total.update(score_one(contract, result))
    judged = total["positive"] - total["covered_by_rules"]
    shown = total["hit"] + total["false_items"]
    return {
        "attempts": len(runs),
        "core_failed": core_failed,
        "law_failed": law_failed,
        "scored": len(runs) - core_failed - law_failed,
        **{key: total[key] for key in COUNT_KEYS},
        "recall": total["hit"] / judged if judged else None,
        "precision": total["hit"] / shown if shown else None,
    }


async def evaluate(
    contracts: Sequence[Contract],
    llm: LlmClient,
    laws: LawServices,
    *,
    repeats: int = REPEATS,
    gap: float = GAP_SECONDS,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> dict[str, Any]:
    """정해 둔 횟수만 실행한다. 실패한 실행을 다시 하지 않는다."""
    retrieval = await retrieval_counts(contracts, laws)
    by_repeat: list[list[tuple[Contract, ContractAnalysis]]] = []
    for _ in range(repeats):
        runs = []
        for contract in contracts:
            await sleep(gap)
            runs.append((contract, await run_contract(contract, llm, laws)))
        by_repeat.append(runs)
    return {
        "retrieval": retrieval,
        "repeats": [summarize(runs) for runs in by_repeat],
        "total": summarize([run for runs in by_repeat for run in runs]),
    }


class _ErrorCounter(logging.Handler):
    """실패 종류를 센다. 분석 코드는 오류 로그에 종류와 코드만 남긴다."""

    def __init__(self) -> None:
        super().__init__(logging.WARNING)
        self.counts: Counter[str] = Counter()

    def emit(self, record: logging.LogRecord) -> None:
        self.counts[f"{record.name.rsplit('.', 1)[-1]}: {record.getMessage()}"] += 1


def _git(*args: str) -> str:
    return subprocess.run(
        ["git", *args], cwd=Path(__file__).parent, capture_output=True, text=True, check=True
    ).stdout.strip()


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def run_settings(data: Path, env: dict[str, str], repeats: int, gap: float) -> dict[str, Any]:
    return {
        "ticket": "SCRUM-236",
        "run_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "data_sha256": hashlib.sha256(data.read_bytes()).hexdigest(),
        "input": "synthetic-text",
        "git_commit": _git("rev-parse", "HEAD"),
        "uncommitted_changes": bool(_git("status", "--porcelain")),
        "deployment": env[llm_azure.DEPLOYMENT_ENV],
        "embedding_deployment": env[law_search_azure.EMBEDDING_DEPLOYMENT_ENV],
        "search_index": env[law_search_azure.SEARCH_INDEX_ENV],
        "law_prompt_sha256": _sha256(law_review.SYSTEM_PROMPT),
        "risk_prompt_sha256": _sha256(risk.SYSTEM_PROMPT),
        "top_k": law_search.TOP_K,
        "max_law_chars": law_review.MAX_LAW_CHARS,
        "law_timeout_seconds": law_review.TIMEOUT_SECONDS,
        "repeats": repeats,
        "gap_seconds": gap,
    }


async def _run_azure(
    contracts: Sequence[Contract], env: dict[str, str], repeats: int, gap: float
) -> dict[str, Any]:
    from azure.identity.aio import DefaultAzureCredential

    endpoint = env[llm_azure.ENDPOINT_ENV]
    async with DefaultAzureCredential() as credential:
        async with (
            llm_azure.AzureOpenAiClient(endpoint, env[llm_azure.DEPLOYMENT_ENV], credential) as llm,
            law_search_azure.AzureEmbeddingClient(
                endpoint, env[law_search_azure.EMBEDDING_DEPLOYMENT_ENV], credential
            ) as embedder,
            law_search_azure.AzureLawIndex(
                env[law_search_azure.SEARCH_ENDPOINT_ENV],
                env[law_search_azure.SEARCH_INDEX_ENV],
                credential,
            ) as index,
        ):
            return await evaluate(
                contracts, llm, LawServices(embedder, index, llm), repeats=repeats, gap=gap
            )


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="추가 확인 항목 평가 (가상 조항만)")
    parser.add_argument("--data", type=Path, default=Path("ai/data/law_review_eval/clauses.csv"))
    parser.add_argument("--out", type=Path, default=Path("ai/artifacts/law_review_eval.json"))
    parser.add_argument("--frozen", action="store_true", help="정답과 설정을 고정했음을 확인")
    parser.add_argument("--repeats", type=int, default=REPEATS)
    parser.add_argument("--gap", type=float, default=GAP_SECONDS)
    args = parser.parse_args(argv)

    # 데이터를 읽거나 Azure 를 부르기 전에 막는다
    if not args.frozen:
        parser.error("정답과 설정을 고정한 뒤 --frozen 을 붙여 돌립니다")
    if args.out.exists():
        parser.error(f"이미 있는 평가 결과는 덮어쓰지 않습니다: {args.out}")
    if _git("status", "--porcelain"):
        parser.error("평가는 커밋하지 않은 변경이 없어야 합니다")
    names = (
        llm_azure.ENDPOINT_ENV,
        llm_azure.DEPLOYMENT_ENV,
        law_search_azure.EMBEDDING_DEPLOYMENT_ENV,
        law_search_azure.SEARCH_ENDPOINT_ENV,
        law_search_azure.SEARCH_INDEX_ENV,
    )
    env = {name: os.environ.get(name, "").strip() for name in names}
    if missing := [name for name, value in env.items() if not value]:
        print(f"환경 변수가 없습니다: {', '.join(missing)}", file=sys.stderr)
        return 2

    contracts = load_contracts(args.data)
    settings = run_settings(args.data, env, args.repeats, args.gap)
    errors = _ErrorCounter()
    logging.getLogger("ai_core").addHandler(errors)
    try:
        metrics = asyncio.run(_run_azure(contracts, env, args.repeats, args.gap))
    finally:
        logging.getLogger("ai_core").removeHandler(errors)
    text = json.dumps(
        {"settings": settings, **metrics, "error_logs": dict(errors.counts)},
        ensure_ascii=False,
        indent=2,
    )
    print(text)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(text + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
