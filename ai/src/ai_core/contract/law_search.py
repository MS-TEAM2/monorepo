"""계약서 조항별 법령 검색 (SCRUM-234, 스펙 R14).

마스킹을 통과한 `MaskedContract` 를 조항으로 나눠, 조항마다 관련 법령 조문을 찾는다.
검색어와 임베딩 입력으로 나가는 계약서 글은 이 글뿐이다 (R6). 계약서 글은 색인하지 않는다.
`MaskedContract` 타입은 마스킹 함수를 거쳤다는 약속이며, 마스킹의 누락까지 막지는 못한다
(`masking` 의 설명 참고).

- 검색 실패는 `LawSearchError` 다. '결과 없음'(빈 목록)과 구분한다. 일부 조항만 성공한 결과는
  돌려주지 않는다.
- 점수 기준으로 거르지 않는다. 기준값은 실제 색인의 결과를 보기 전에는 정하지 않는다.
  따라서 결과에 있다고 해서 그 조항과 관련된 조문이라는 뜻은 아니다.
- 오류·로그·repr 에는 계약서 내용을 넣지 않는다 (R10).
"""

import asyncio
import logging
import re
from collections.abc import Coroutine, Sequence
from dataclasses import dataclass, field
from typing import Any, Protocol

from ai_core.contract.masking import MaskedContract

logger = logging.getLogger(__name__)

# 측정으로 확정한 값이 아닌 임시값
TOP_K = 5
EMBED_BATCH = 16
# 동시에 보내는 요청 수. 크게 하면 빨라지지만 서비스의 요청 제한에 걸릴 수 있다.
# 조항 120개 검색(Free 등급, 3회)이 1개씩은 24~25초, 5개는 6.4~8.1초, 10개는 3.5~4.0초,
# 16개는 2.9~4.0초였다. 임베딩 동시 수는 따로 재지 않았다
EMBED_CONCURRENCY = 4
SEARCH_CONCURRENCY = 10
MAX_CLAUSE_CHARS = 2000  # 이보다 길어지면 줄 경계에서 나눈다. 한 줄은 나누지 않는다

ERROR_EMBEDDING = "embedding_failed"
ERROR_SEARCH = "search_failed"
SEARCH_ERROR_CODES = (ERROR_EMBEDDING, ERROR_SEARCH)

# '제3조', '제3조(차임)', '제 3 조의2 [해지]'. 줄 첫머리의 '제3조에 따라' 같은 문장은 아니다
_ARTICLE_HEADING = re.compile(r"^\s*제\s*\d+\s*조(?:\s*의\s*\d+)?(?=\s*[(\[【:]|\s|$)")
# '1.' '2)' '(3)' '④'. '1.5%' 와 '2027. 3. 1.' 은 아니다
_NUMBERED_ITEM = re.compile(r"^\s*(?:\d{1,2}[.)](?!\d)|\(\d{1,2}\)|[①-⑳])")
# '[특약사항]', '■ 특약 사항'. 그 뒤의 번호 없는 줄은 한 줄씩 본다
_SPECIAL_HEADING = re.compile(r"^\W*특\s*약\s*(?:사\s*항|조\s*항)?\W*$")
_HANGUL = re.compile(r"[가-힣]")


@dataclass(frozen=True)
class LawArticle:
    """색인에 넣는 법령 조문 하나."""

    law_name: str  # 법률과 시행령은 이름으로 구분한다
    article_no: str  # '10', '19의2'
    title: str
    text: str
    effective_date: str  # YYYY-MM-DD
    source_url: str
    checked_on: str  # YYYY-MM-DD


@dataclass(frozen=True)
class LawHit:
    article: LawArticle
    score: float  # 검색 서비스의 점수. 관련 확률이 아니다


@dataclass(frozen=True)
class Clause:
    """계약서의 조항 하나. positions 는 포함한 줄의 (쪽, 줄) 이고 모두 1부터 센다."""

    positions: tuple[tuple[int, int], ...]
    text: str = field(repr=False)  # 마스킹한 글도 계약서 내용이다


@dataclass(frozen=True)
class ClauseLaws:
    clause: Clause
    hits: tuple[LawHit, ...]


class LawSearchError(Exception):
    """법령 검색 실패. 코드만 담고 계약서 내용은 담지 않는다."""

    def __init__(self, code: str):
        if code not in SEARCH_ERROR_CODES:
            raise ValueError(f"법령 검색 오류 코드가 아닙니다: {code}")
        super().__init__(code)
        self.code = code


class Embedder(Protocol):
    async def embed(self, texts: Sequence[str]) -> list[list[float]]:
        """글마다 벡터 하나를 입력 순서대로 돌려준다."""
        ...


class LawSearcher(Protocol):
    async def search(self, text: str, vector: Sequence[float], top: int) -> list[LawHit]:
        """점수가 높은 순서로 최대 top 개를 돌려준다. 없으면 빈 목록."""
        ...


def split_clauses(contract: MaskedContract) -> list[Clause]:
    """'제N조'와 번호 항목에서 새 조항을 시작하고, 다음 표시 전까지의 줄을 이어 붙인다.

    표시를 만나기 전의 줄과 특약 제목 뒤의 번호 없는 줄은 한 줄이 한 조항이다. 조항은 쪽을 넘어
    이어질 수 있다. 마지막 조항 뒤의 서명란처럼 표시 없이 따라오는 줄은 그 조항에 붙는다.
    한글이 없는 조항(쪽 번호 등)은 뺀다.
    """
    groups: list[list[tuple[int, int, str]]] = []
    open_group: list[tuple[int, int, str]] | None = None  # 다음 줄을 이어 붙일 조항
    for page in contract.pages:
        for number, raw in enumerate(page.lines, start=1):
            line = raw.strip()
            if not line:
                continue
            if _SPECIAL_HEADING.match(line):
                open_group = None
                continue
            item = (page.page_no, number, line)
            if _ARTICLE_HEADING.match(line) or _NUMBERED_ITEM.match(line):
                open_group = [item]
                groups.append(open_group)
            elif open_group is None:
                groups.append([item])
            elif sum(len(text) + 1 for _, _, text in open_group) + len(line) > MAX_CLAUSE_CHARS:
                open_group = [item]
                groups.append(open_group)
            else:
                open_group.append(item)
    clauses = []
    for group in groups:
        text = "\n".join(text for _, _, text in group)
        if _HANGUL.search(text):
            clauses.append(Clause(tuple((page, line) for page, line, _ in group), text))
    return clauses


async def _gather_limited[T](calls: Sequence[Coroutine[Any, Any, T]], limit: int) -> list[T]:
    """최대 limit 개씩 동시에 실행하고 입력 순서대로 돌려준다.

    하나가 LawSearchError 를 내면 나머지는 취소하고 그 오류를 낸다. 시작하지 않은 호출은
    보내지 않는다.
    """
    slots = asyncio.Semaphore(limit)
    started = [False] * len(calls)

    async def run(index: int) -> T:
        async with slots:
            started[index] = True
            return await calls[index]

    try:
        async with asyncio.TaskGroup() as group:
            tasks = [group.create_task(run(index)) for index in range(len(calls))]
    except* LawSearchError as failed:
        raise failed.exceptions[0] from None
    finally:
        for call, was_started in zip(calls, started, strict=True):
            if not was_started:
                call.close()  # 실행하지 않은 코루틴의 경고를 막는다
    return [task.result() for task in tasks]


async def search_laws(
    contract: MaskedContract,
    embedder: Embedder,
    searcher: LawSearcher,
    *,
    top: int = TOP_K,
    clauses: Sequence[Clause] | None = None,
) -> list[ClauseLaws]:
    """조항마다 관련 법령 조문을 찾아 계약서 순서대로 돌려준다.

    clauses 를 넘기면 그 조항만 검색한다(판정할 특약만 보낼 때). 넘기지 않으면 계약서 전체다.

    마스킹하지 않은 입력(글, OCR 결과 등)은 아무것도 밖으로 보내기 전에 TypeError 로 거부한다.
    임베딩이나 검색이 한 번이라도 실패하면 LawSearchError 를 낸다.
    """
    if not isinstance(contract, MaskedContract):
        raise TypeError("법령 검색은 MaskedContract 만 받습니다")
    clauses = split_clauses(contract) if clauses is None else list(clauses)

    async def embed(batch: list[str]) -> list[list[float]]:
        try:
            embedded = await embedder.embed(batch)
            if len(embedded) != len(batch):
                raise ValueError
        except Exception as error:  # 원인 메시지에 글이 섞일 수 있어 종류만 남기고 끊는다
            logger.error("조항 임베딩 실패 error=%s", type(error).__name__)
            raise LawSearchError(ERROR_EMBEDDING) from None
        return embedded

    async def search(clause: Clause, vector: list[float]) -> ClauseLaws:
        try:
            hits = await searcher.search(clause.text, vector, top)
        except Exception as error:
            logger.error("법령 검색 실패 error=%s", type(error).__name__)
            raise LawSearchError(ERROR_SEARCH) from None
        return ClauseLaws(clause, tuple(hits[:top]))

    texts = [clause.text for clause in clauses]
    batches = [texts[start : start + EMBED_BATCH] for start in range(0, len(texts), EMBED_BATCH)]
    embedded = await _gather_limited([embed(batch) for batch in batches], EMBED_CONCURRENCY)
    vectors = [vector for batch in embedded for vector in batch]
    results = await _gather_limited(
        [search(clause, vector) for clause, vector in zip(clauses, vectors, strict=True)],
        SEARCH_CONCURRENCY,
    )
    logger.info(
        "법령 검색 완료 clauses=%d with_hits=%d",
        len(results),
        sum(bool(result.hits) for result in results),
    )
    return results
