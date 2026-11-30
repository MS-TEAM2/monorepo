"""Azure OpenAI 호출 (SCRUM-217). `extract.LlmClient` 의 실제 구현이다.

v1 Chat Completions(`/openai/v1/chat/completions`)를 REST 로 부른다. 인증은 Entra ID 이고 API 키는
쓰지 않는다. 호출하는 계정·관리 ID 에는 `Cognitive Services OpenAI User` 역할이 필요하다.

- 마스킹한 글만 넘기는 것(R6)은 호출하는 쪽이 `MaskedContract` 로 보장한다. 이 클라이언트는
  받은 글을 그대로 보낸다.
- 응답은 JSON 객체 형식으로 받는다. 이 형식은 지시 글에 "JSON" 이라는 말이 있어야 쓸 수 있다.
- `store` 는 끈다. 응답을 평가·증류용으로 저장하지 않는 설정이며, 남용 모니터링 보관과는 별개다
  (`specs/contract-analysis/external-ai-privacy.md`).
- 온도·추론 강도·출력 토큰 수는 지정하지 않고 배포의 기본값을 따른다.
- 오류와 로그에는 상태 코드와 오류 종류만 남기고 요청·응답 본문은 남기지 않는다 (R10).
"""

import asyncio
import logging
from collections.abc import Sequence
from typing import Any

from azure.core import AsyncPipelineClient
from azure.core.credentials_async import AsyncTokenCredential
from azure.core.exceptions import AzureError
from azure.core.pipeline.policies import AsyncBearerTokenCredentialPolicy
from azure.core.rest import HttpRequest

logger = logging.getLogger(__name__)

ENDPOINT_ENV = "AZURE_OPENAI_ENDPOINT"  # 예: https://oai-jjcs.openai.azure.com/
DEPLOYMENT_ENV = "AZURE_OPENAI_DEPLOYMENT"  # 예: gpt-5.4-mini
PATH = "/openai/v1/chat/completions"
SCOPE = "https://cognitiveservices.azure.com/.default"

# 측정으로 정한 값이 아닌 임시값. 시도 하나의 제한이라 다시 시도하면 전체 시간은 더 길어진다
TIMEOUT_SECONDS = 60.0
RETRY_DELAYS_SECONDS = (2.0, 5.0)  # 다시 시도하기 전 간격. 처음을 포함해 3번
MAX_RETRY_AFTER_SECONDS = 20.0  # 서비스가 더 길게 기다리라고 해도 여기까지만 기다린다
RETRY_STATUSES = (429, 500, 502, 503, 504)


class LlmError(Exception):
    """호출 실패. 코드만 담고 요청·응답 내용은 담지 않는다.

    코드: unavailable(연결 실패·시간 초과), http_<상태>, content_filtered, truncated,
    empty_response, bad_response
    """

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class AzureOpenAiClient:
    def __init__(
        self,
        endpoint: str,
        deployment: str,
        credential: AsyncTokenCredential,
        *,
        timeout: float = TIMEOUT_SECONDS,
        retry_delays: Sequence[float] = RETRY_DELAYS_SECONDS,
    ):
        self._endpoint = endpoint.rstrip("/")
        self._deployment = deployment
        self._client = AsyncPipelineClient(
            base_url=self._endpoint,
            policies=[AsyncBearerTokenCredentialPolicy(credential, SCOPE)],
        )
        self._timeout = timeout
        self._retry_delays = tuple(retry_delays)

    async def close(self) -> None:
        await self._client.close()

    async def __aenter__(self) -> "AzureOpenAiClient":
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.close()

    async def complete(self, system: str, user: str) -> str:
        body = {
            "model": self._deployment,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            "response_format": {"type": "json_object"},
            "store": False,
        }
        for attempt in range(len(self._retry_delays) + 1):
            request = HttpRequest("POST", f"{self._endpoint}{PATH}", json=body)
            retry_after = 0.0
            # send_request 는 본문까지 읽어 둔다. 다시 read() 하지 않는다 (pii_detect 와 같은 이유)
            try:
                async with asyncio.timeout(self._timeout):
                    response = await self._client.send_request(request)
            except (AzureError, TimeoutError, OSError) as error:
                logger.warning("LLM 호출 오류 error=%s", type(error).__name__)
                code = "unavailable"
            else:
                status = response.status_code
                if status == 200:
                    return _content(_json(response))
                logger.warning("LLM 응답 오류 status=%d", status)
                if status == 400 and _is_content_filter(response):
                    raise LlmError("content_filtered")
                code = f"http_{status}"
                if status not in RETRY_STATUSES:
                    raise LlmError(code)
                retry_after = _retry_after(response)
            if attempt < len(self._retry_delays):
                await asyncio.sleep(max(self._retry_delays[attempt], retry_after))
        raise LlmError(code)


def _json(response: Any) -> Any:
    try:
        return response.json()
    except Exception:
        # 해석 오류 메시지에는 본문 일부가 담길 수 있어 이어 붙이지 않는다
        raise LlmError("bad_response") from None


def _is_content_filter(response: Any) -> bool:
    try:
        return response.json()["error"]["code"] == "content_filter"
    except Exception:
        return False


def _retry_after(response: Any) -> float:
    """초 단위 Retry-After 만 따른다. 없거나 다른 형식이면 0."""
    try:
        seconds = float(response.headers["Retry-After"])
    except (KeyError, TypeError, ValueError):
        return 0.0
    return min(seconds, MAX_RETRY_AFTER_SECONDS) if seconds > 0 else 0.0


def _content(data: Any) -> str:
    """끝까지 나온 답의 글만 돌려준다."""
    try:
        choice = data["choices"][0]
        reason = choice["finish_reason"]
        message = choice["message"]
        content = message.get("content")
        refusal = message.get("refusal")
    except Exception:
        raise LlmError("bad_response") from None
    if reason == "content_filter" or refusal:
        raise LlmError("content_filtered")
    if reason == "length":
        raise LlmError("truncated")
    if reason != "stop":
        raise LlmError("bad_response")
    if content is None or (isinstance(content, str) and not content.strip()):
        raise LlmError("empty_response")
    if not isinstance(content, str):
        raise LlmError("bad_response")
    return content
