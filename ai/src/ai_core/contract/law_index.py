"""법령 조문을 AI Search 색인에 넣는 스크립트 (SCRUM-234).

    uv run python -m ai_core.contract.law_index <조문.jsonl>
    uv run python -m ai_core.contract.law_index <조문.jsonl> --check   # 파일 검사만. 호출 없음

입력은 수집·검사를 통과한 조문의 UTF-8 JSONL 이다. 한 줄이 조문 하나이고 `LawArticle` 의 항목을
모두 글로 담는다. 한 줄이라도 형식이 틀리면 아무것도 넣지 않는다.

환경 변수: AZURE_SEARCH_ENDPOINT, AZURE_SEARCH_INDEX, AZURE_OPENAI_ENDPOINT,
AZURE_OPENAI_EMBEDDING_DEPLOYMENT. 인증은 `az login` 또는 관리 ID 이며 필요한 역할은
`law_search_azure` 에 적었다.

적재가 모두 성공하면 입력 파일에 없는 조문(범위에서 뺀 조문)을 색인에서 지운다. 그래서 입력
파일은 항상 색인할 조문 전체여야 한다. 적재가 실패하면 아무것도 지우지 않는다.
"""

import argparse
import asyncio
import json
import os
import re
import sys
from collections.abc import Sequence
from dataclasses import fields
from datetime import date
from pathlib import Path

from ai_core.contract.law_search import EMBED_BATCH, Embedder, LawArticle
from ai_core.contract.law_search_azure import (
    EMBEDDING_DEPLOYMENT_ENV,
    SEARCH_ENDPOINT_ENV,
    SEARCH_INDEX_ENV,
    AzureEmbeddingClient,
    AzureLawIndex,
    LawServiceError,
    document_key,
)
from ai_core.contract.llm_azure import ENDPOINT_ENV as OPENAI_ENDPOINT_ENV

_FIELDS = tuple(item.name for item in fields(LawArticle))
_ARTICLE_NO = re.compile(r"[1-9]\d*(?:의[1-9]\d*)?")
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
_ENVS = (SEARCH_ENDPOINT_ENV, SEARCH_INDEX_ENV, OPENAI_ENDPOINT_ENV, EMBEDDING_DEPLOYMENT_ENV)


class ArticleFileError(Exception):
    """입력 파일의 형식 오류."""


def load_articles(path: Path) -> list[LawArticle]:
    """조문 파일을 읽는다. 정한 항목 밖의 항목은 무시한다."""
    articles: list[LawArticle] = []
    seen: set[tuple[str, str]] = set()
    with path.open(encoding="utf-8") as file:
        for number, line in enumerate(file, start=1):
            if not line.strip():
                continue
            try:
                article = _article(json.loads(line))
            except (ValueError, KeyError, TypeError) as error:
                detail = "JSON 이 아님" if isinstance(error, json.JSONDecodeError) else str(error)
                raise ArticleFileError(f"{number}번째 줄: {detail}") from None
            key = (article.law_name, article.article_no)
            if key in seen:
                raise ArticleFileError(f"{number}번째 줄: 같은 법령의 같은 조가 두 번 있음")
            seen.add(key)
            articles.append(article)
    if not articles:
        raise ArticleFileError("조문이 없음")
    return articles


def _article(item: object) -> LawArticle:
    if not isinstance(item, dict):
        raise ValueError("객체가 아님")
    values = {}
    for name in _FIELDS:
        value = item.get(name)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"{name} 이 없거나 빈 글임")
        values[name] = value.strip()
    if not _ARTICLE_NO.fullmatch(values["article_no"]):
        raise ValueError("article_no 는 '10' 또는 '19의2' 형식이어야 함")
    for name in ("effective_date", "checked_on"):
        if not _DATE.fullmatch(values[name]) or not _is_date(values[name]):
            raise ValueError(f"{name} 은 YYYY-MM-DD 형식의 날짜여야 함")
    if not values["source_url"].startswith(("https://", "http://")):
        raise ValueError("source_url 이 주소가 아님")
    return LawArticle(**values)


def _is_date(value: str) -> bool:
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def embedding_text(article: LawArticle) -> str:
    number, _, branch = article.article_no.partition("의")
    label = f"제{number}조의{branch}" if branch else f"제{number}조"
    return f"{article.law_name} {label} {article.title}\n{article.text}"


async def index_articles(
    articles: Sequence[LawArticle], embedder: Embedder, index: AzureLawIndex
) -> tuple[int, int]:
    """임베딩을 모두 만든 뒤 색인을 준비하고 넣고, 입력에 없는 문서를 지운다.

    (넣은 조문 수, 지운 문서 수)를 돌려준다.
    """
    vectors: list[list[float]] = []
    for start in range(0, len(articles), EMBED_BATCH):
        batch = [embedding_text(article) for article in articles[start : start + EMBED_BATCH]]
        vectors.extend(await embedder.embed(batch))
    # 벡터 크기는 배포한 임베딩 모델에 따라 다르므로 응답에서 읽는다
    await index.create_or_update(len(vectors[0]))
    await index.upload(articles, vectors)
    wanted = {document_key(article) for article in articles}
    stale = sorted(await index.keys() - wanted)
    if stale:
        await index.delete(stale)
    return len(articles), len(stale)


async def _run(articles: Sequence[LawArticle], settings: dict[str, str]) -> tuple[int, int]:
    from azure.identity.aio import DefaultAzureCredential

    async with DefaultAzureCredential() as credential:
        async with (
            AzureEmbeddingClient(
                settings[OPENAI_ENDPOINT_ENV], settings[EMBEDDING_DEPLOYMENT_ENV], credential
            ) as embedder,
            AzureLawIndex(
                settings[SEARCH_ENDPOINT_ENV], settings[SEARCH_INDEX_ENV], credential
            ) as index,
        ):
            return await index_articles(articles, embedder, index)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="법령 조문을 AI Search 색인에 넣는다")
    parser.add_argument("path", type=Path, help="조문 JSONL 파일")
    parser.add_argument("--check", action="store_true", help="파일 검사만 한다")
    args = parser.parse_args(argv)
    try:
        articles = load_articles(args.path)
    except (OSError, UnicodeError, ArticleFileError) as error:
        print(f"조문 파일 오류: {error}", file=sys.stderr)
        return 1
    laws = len({article.law_name for article in articles})
    print(f"조문 파일 확인: 법령 {laws}개, 조문 {len(articles)}개")
    if args.check:
        return 0
    settings = {name: os.environ.get(name, "") for name in _ENVS}
    missing = [name for name, value in settings.items() if not value]
    if missing:
        print(f"환경 변수가 없음: {', '.join(missing)}", file=sys.stderr)
        return 1
    try:
        count, removed = asyncio.run(_run(articles, settings))
    except LawServiceError as error:
        print(f"적재 실패: {error.code}", file=sys.stderr)
        return 1
    print(f"적재 완료: 조문 {count}개, 목록에 없어 지운 문서 {removed}개")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
