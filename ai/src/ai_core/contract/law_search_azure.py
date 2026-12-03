"""Azure AI Search 와 Azure OpenAI 임베딩 호출 (SCRUM-234).

`law_search.Embedder`·`LawSearcher` 의 실제 구현과 색인 생성·적재다. REST 로 부른다.
인증은 Entra ID 이고 API 키는 쓰지 않는다. 검색 서비스는 역할 기반 접근을 켜야 하고,
필요한 역할은 다음과 같다.

- 검색: Search Index Data Reader
- 조문 적재: Search Index Data Contributor
- 색인 생성·변경: Search Service Contributor
- 임베딩: Cognitive Services OpenAI User

- 마스킹한 글만 넘기는 것(R6)은 `law_search.search_laws` 가 `MaskedContract` 로 보장한다.
  이 모듈의 클래스는 받은 글을 그대로 보내므로 계약서 글을 직접 넘기지 않는다.
- 색인에는 법령 조문만 넣는다. 계약서 글은 넣지 않는다.
- 오류와 로그에는 상태 코드와 오류 종류만 남기고 요청·응답 본문은 남기지 않는다 (R10).
"""

import asyncio
import hashlib
import logging
import math
from collections.abc import Sequence
from dataclasses import asdict, fields
from typing import Any

from azure.core import AsyncPipelineClient
from azure.core.credentials_async import AsyncTokenCredential
from azure.core.exceptions import AzureError
from azure.core.pipeline.policies import AsyncBearerTokenCredentialPolicy
from azure.core.rest import HttpRequest

from ai_core.contract.law_search import LawArticle, LawHit

logger = logging.getLogger(__name__)

SEARCH_ENDPOINT_ENV = "AZURE_SEARCH_ENDPOINT"  # 예: https://<서비스>.search.windows.net
SEARCH_INDEX_ENV = "AZURE_SEARCH_INDEX"
EMBEDDING_DEPLOYMENT_ENV = "AZURE_OPENAI_EMBEDDING_DEPLOYMENT"  # 엔드포인트는 llm_azure 와 같다

SEARCH_SCOPE = "https://search.azure.com/.default"
OPENAI_SCOPE = "https://cognitiveservices.azure.com/.default"
SEARCH_API_VERSION = "2024-07-01"
EMBEDDINGS_PATH = "/openai/v1/embeddings"

# 측정으로 정한 값이 아닌 임시값
TIMEOUT_SECONDS = 30.0
RETRY_DELAYS_SECONDS = (2.0, 5.0)  # 처음을 포함해 3번
MAX_RETRY_AFTER_SECONDS = 20.0
RETRY_STATUSES = (429, 500, 502, 503, 504)
UPLOAD_BATCH = 100
KEY_PAGE = 1000  # 문서 키를 한 번에 받는 수. 서비스의 top 상한(1000)과 같다

_ARTICLE_FIELDS = tuple(item.name for item in fields(LawArticle))
_TEXT_FIELDS = ("title", "text")
_VECTOR_FIELD = "vector"


class LawServiceError(Exception):
    """호출 실패. 코드만 담고 요청·응답 내용은 담지 않는다.

    코드: unavailable(연결 실패·시간 초과), http_<상태>, bad_response, upload_failed,
    delete_failed
    """

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class _RestClient:
    def __init__(
        self,
        endpoint: str,
        credential: AsyncTokenCredential,
        scope: str,
        *,
        timeout: float = TIMEOUT_SECONDS,
        retry_delays: Sequence[float] = RETRY_DELAYS_SECONDS,
    ):
        self._endpoint = endpoint.rstrip("/")
        self._client = AsyncPipelineClient(
            base_url=self._endpoint,
            policies=[AsyncBearerTokenCredentialPolicy(credential, scope)],
        )
        self._timeout = timeout
        self._retry_delays = tuple(retry_delays)

    async def close(self) -> None:
        await self._client.close()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.close()

    async def _send(
        self,
        method: str,
        path: str,
        body: dict,
        *,
        ok: tuple[int, ...] = (200,),
        headers: dict[str, str] | None = None,
    ) -> Any:
        """성공한 응답을 돌려준다. 이 모듈의 요청은 다시 보내도 결과가 같다."""
        for attempt in range(len(self._retry_delays) + 1):
            request = HttpRequest(method, f"{self._endpoint}{path}", json=body, headers=headers)
            retry_after = 0.0
            try:
                async with asyncio.timeout(self._timeout):
                    response = await self._client.send_request(request)
            except (AzureError, TimeoutError, OSError) as error:
                logger.warning("법령 검색 서비스 호출 오류 error=%s", type(error).__name__)
                code = "unavailable"
            else:
                status = response.status_code
                if status in ok:
                    return response
                logger.warning("법령 검색 서비스 응답 오류 status=%d", status)
                code = f"http_{status}"
                if status not in RETRY_STATUSES:
                    raise LawServiceError(code)
                retry_after = _retry_after(response)
            if attempt < len(self._retry_delays):
                await asyncio.sleep(max(self._retry_delays[attempt], retry_after))
        raise LawServiceError(code)


def _retry_after(response: Any) -> float:
    """초 단위 Retry-After 만 따른다. 없거나 다른 형식이면 0."""
    try:
        seconds = float(response.headers["Retry-After"])
    except (KeyError, TypeError, ValueError):
        return 0.0
    return min(seconds, MAX_RETRY_AFTER_SECONDS) if seconds > 0 else 0.0


def _values(response: Any, key: str) -> list[Any]:
    try:
        values = response.json()[key]
        if not isinstance(values, list):
            raise TypeError
    except Exception:
        # 해석 오류 메시지에는 본문 일부가 담길 수 있어 이어 붙이지 않는다
        raise LawServiceError("bad_response") from None
    return values


def _vector(value: Any) -> list[float]:
    if (
        not isinstance(value, list)
        or not value
        or not all(type(x) in (int, float) and math.isfinite(x) for x in value)
    ):
        raise LawServiceError("bad_response")
    return [float(x) for x in value]


class AzureEmbeddingClient(_RestClient):
    def __init__(
        self, endpoint: str, deployment: str, credential: AsyncTokenCredential, **kwargs: Any
    ):
        super().__init__(endpoint, credential, OPENAI_SCOPE, **kwargs)
        self._deployment = deployment

    async def embed(self, texts: Sequence[str]) -> list[list[float]]:
        if not texts:
            return []
        response = await self._send(
            "POST",
            EMBEDDINGS_PATH,
            {"model": self._deployment, "input": list(texts), "encoding_format": "float"},
        )
        data = _values(response, "data")
        try:
            by_index = {item["index"]: item["embedding"] for item in data}
            if len(data) != len(texts):
                raise ValueError
            vectors = [_vector(by_index[index]) for index in range(len(texts))]
        except (KeyError, TypeError, ValueError):
            raise LawServiceError("bad_response") from None
        if len({len(vector) for vector in vectors}) != 1:
            raise LawServiceError("bad_response")
        return vectors


def document_key(article: LawArticle) -> str:
    """문서 키에는 한글을 쓸 수 없다. 같은 법령의 같은 조는 같은 키라 다시 적재하면 덮어쓴다."""
    return hashlib.sha256(f"{article.law_name}\n{article.article_no}".encode()).hexdigest()


def index_definition(name: str, dimensions: int) -> dict:
    """조문 하나가 문서 하나인 색인. 제목과 본문은 한국어 분석기로 검색한다."""
    columns: list[dict] = [{"name": "id", "type": "Edm.String", "key": True, "searchable": False}]
    for column in _ARTICLE_FIELDS:
        definition = {"name": column, "type": "Edm.String", "searchable": column in _TEXT_FIELDS}
        if column in _TEXT_FIELDS:
            definition["analyzer"] = "ko.lucene"
        columns.append(definition)
    columns.append(
        {
            "name": _VECTOR_FIELD,
            "type": "Collection(Edm.Single)",
            "searchable": True,
            "retrievable": False,
            "dimensions": dimensions,
            "vectorSearchProfile": "law-vector",
        }
    )
    return {
        "name": name,
        "fields": columns,
        "vectorSearch": {
            "algorithms": [{"name": "law-hnsw", "kind": "hnsw"}],
            "profiles": [{"name": "law-vector", "algorithm": "law-hnsw"}],
        },
    }


class AzureLawIndex(_RestClient):
    def __init__(self, endpoint: str, index: str, credential: AsyncTokenCredential, **kwargs: Any):
        super().__init__(endpoint, credential, SEARCH_SCOPE, **kwargs)
        self._index = index

    def _path(self, suffix: str = "") -> str:
        return f"/indexes/{self._index}{suffix}?api-version={SEARCH_API_VERSION}"

    async def create_or_update(self, dimensions: int) -> None:
        """색인이 없으면 만든다. 벡터 크기처럼 바꿀 수 없는 항목이 다르면 서비스가 거부한다."""
        await self._send(
            "PUT",
            self._path(),
            index_definition(self._index, dimensions),
            ok=(200, 201, 204),
            headers={"Prefer": "return=representation"},
        )

    async def upload(
        self, articles: Sequence[LawArticle], vectors: Sequence[Sequence[float]]
    ) -> None:
        """조문을 넣거나 덮어쓴다. 목록에서 빠진 예전 문서는 지우지 않는다(`delete` 를 쓴다).

        하나라도 실패하면 LawServiceError 를 낸다. 그때까지 넣은 문서는 색인에 남는다.
        """
        documents = [
            {
                "@search.action": "mergeOrUpload",
                "id": document_key(article),
                **asdict(article),
                _VECTOR_FIELD: list(vector),
            }
            for article, vector in zip(articles, vectors, strict=True)
        ]
        for start in range(0, len(documents), UPLOAD_BATCH):
            batch = documents[start : start + UPLOAD_BATCH]
            # 일부만 실패하면 207 이다
            response = await self._send(
                "POST", self._path("/docs/index"), {"value": batch}, ok=(200, 207)
            )
            results = _values(response, "value")
            succeeded = sum(
                isinstance(item, dict) and item.get("status") is True for item in results
            )
            if succeeded != len(batch):
                logger.error("조문 적재 실패 failed=%d", len(batch) - succeeded)
                raise LawServiceError("upload_failed")

    async def keys(self) -> set[str]:
        """색인에 있는 문서 키 전체. 키 순서로 정렬해 쪽마다 받는다.

        적재 직후에는 새 문서가 아직 안 보일 수 있다. 빠진 문서를 찾는 데만 쓰므로 괜찮다.
        """
        found: set[str] = set()
        offset = 0
        while True:
            response = await self._send(
                "POST",
                self._path("/docs/search"),
                {"search": "*", "select": "id", "orderby": "id", "top": KEY_PAGE, "skip": offset},
            )
            page = _values(response, "value")
            for item in page:
                key = item.get("id") if isinstance(item, dict) else None
                if not isinstance(key, str) or not key:
                    raise LawServiceError("bad_response")
                found.add(key)
            if len(page) < KEY_PAGE:
                return found
            offset += len(page)

    async def delete(self, keys: Sequence[str]) -> None:
        """키로 문서를 지운다. 하나라도 실패하면 LawServiceError 를 낸다."""
        documents = [{"@search.action": "delete", "id": key} for key in keys]
        for start in range(0, len(documents), UPLOAD_BATCH):
            batch = documents[start : start + UPLOAD_BATCH]
            response = await self._send(
                "POST", self._path("/docs/index"), {"value": batch}, ok=(200, 207)
            )
            results = _values(response, "value")
            succeeded = sum(
                isinstance(item, dict) and item.get("status") is True for item in results
            )
            if succeeded != len(batch):
                logger.error("조문 삭제 실패 failed=%d", len(batch) - succeeded)
                raise LawServiceError("delete_failed")

    async def search(self, text: str, vector: Sequence[float], top: int) -> list[LawHit]:
        """키워드와 벡터를 함께 쓴다."""
        response = await self._send(
            "POST",
            self._path("/docs/search"),
            {
                "search": text,
                "searchFields": ",".join(_TEXT_FIELDS),
                "select": ",".join(_ARTICLE_FIELDS),
                "top": top,
                "vectorQueries": [
                    {"kind": "vector", "vector": list(vector), "fields": _VECTOR_FIELD, "k": top}
                ],
            },
        )
        return [_hit(item) for item in _values(response, "value")]


def _hit(item: Any) -> LawHit:
    try:
        values = {column: item[column] for column in _ARTICLE_FIELDS}
        score = item["@search.score"]
        if not all(isinstance(value, str) for value in values.values()):
            raise TypeError
        if type(score) not in (int, float) or not math.isfinite(score):
            raise TypeError
    except (KeyError, TypeError):
        raise LawServiceError("bad_response") from None
    return LawHit(LawArticle(**values), float(score))
