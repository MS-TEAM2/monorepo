"""계약서 분석 작업 실행기. 앱 시작 때 한 번 만들고 종료 때 닫는다(SCRUM-226)."""

import asyncio
import logging
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from ai_core.contract.extract import LlmClient
from ai_core.contract.law_review import LawServices
from app.config import Settings
from app.contracts import service
from app.contracts.service import AnalysisFile, AnalysisServices
from app.push import service as push_service
from app.storage import TempFileStore

logger = logging.getLogger(__name__)


class ContractAnalyzer:
    """요청과 따로 분석 작업을 돌린다. 동시에 도는 작업 수를 제한한다.

    작업은 요청의 세션을 쓰지 않고 `session_factory`로 새 세션을 연다(backend/AGENTS.md).
    """

    def __init__(
        self,
        # 세션을 열지 않고 들고만 있다. 작업마다 run_analysis가 새 세션을 연다.
        session_factory: async_sessionmaker,
        store: TempFileStore,
        services: AnalysisServices,
        concurrency: int,
        # 분석이 끝난 뒤 결과를 알리는 함수(푸시 알림, F18). 실패해도 분석 결과에는 영향이 없다.
        notify: Callable[[uuid.UUID], Awaitable[None]] | None = None,
    ):
        self._session_factory = session_factory
        self._store = store
        self._services = services
        self._slots = asyncio.Semaphore(concurrency)
        self._notify = notify
        self._tasks: set[asyncio.Task] = set()

    def start(self, contract_id: uuid.UUID, files: list[AnalysisFile]) -> None:
        task = asyncio.create_task(self._run(contract_id, files))
        # 참조를 들고 있지 않으면 작업이 끝나기 전에 사라질 수 있다.
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _run(self, contract_id: uuid.UUID, files: list[AnalysisFile]) -> None:
        async with self._slots:
            try:
                await service.run_analysis(
                    self._session_factory, self._store, self._services, contract_id, files
                )
            except Exception as error:
                # 상태를 저장하지 못했다. 멈춘 작업으로 남아 10분 뒤 실패 처리된다.
                logger.error("계약서 분석 작업 오류 error=%s", type(error).__name__)
                return
        # 분석 슬롯을 놓은 뒤 알린다. 처리 중·취소된 계약이면 알림을 보내지 않는다.
        if self._notify is not None:
            await self._notify(contract_id)

    async def close(self) -> None:
        """종료할 때 도는 작업을 취소한다. OCR 보관분은 `run_ocr`가 취소 중에도 지운다."""
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)


@asynccontextmanager
async def open_law_services(
    settings: Settings, credential, llm: LlmClient
) -> AsyncIterator[LawServices | None]:
    """법령 검색 설정이 모두 있으면 클라이언트를 연다. 아니면 None이고 법령 확인만 끈다."""
    if not service.law_search_configured():
        yield None
        return

    from ai_core.contract.law_search_azure import AzureEmbeddingClient, AzureLawIndex

    async with (
        AzureEmbeddingClient(
            settings.azure_openai_endpoint, settings.azure_openai_embedding_deployment, credential
        ) as embedder,
        AzureLawIndex(
            settings.azure_search_endpoint, settings.azure_search_index, credential
        ) as searcher,
    ):
        yield LawServices(embedder=embedder, searcher=searcher, llm=llm)


@asynccontextmanager
async def open_contract_analyzer(
    settings: Settings,
    session_factory: async_sessionmaker[AsyncSession] | None,
    store: TempFileStore,
) -> AsyncIterator[ContractAnalyzer | None]:
    """DB와 분석 서비스 주소가 모두 있으면 Azure 클라이언트로 실행기를 연다. 아니면 None.

    인증은 관리 ID(DefaultAzureCredential)로 한다. 클라이언트는 이벤트 루프에 묶여 lifespan 안에서
    열고 닫는다.
    """
    if session_factory is None or not service.analysis_configured():
        yield None
        return

    from azure.identity.aio import DefaultAzureCredential

    from ai_core.contract.llm_azure import AzureOpenAiClient
    from ai_core.contract.ocr_azure import AzureOcrClient
    from ai_core.contract.pii_detect import AzurePiiDetector

    async with DefaultAzureCredential() as credential:
        async with (
            AzureOcrClient(settings.azure_docintel_endpoint, credential) as ocr,
            AzurePiiDetector(settings.azure_language_endpoint, credential) as detector,
            AzureOpenAiClient(
                settings.azure_openai_endpoint, settings.azure_openai_deployment, credential
            ) as llm,
        ):
            async with (
                open_law_services(settings, credential, llm) as laws,
                push_service.open_http_client() as push_http,
            ):

                async def notify(contract_id: uuid.UUID) -> None:
                    await push_service.notify_contract_result(
                        session_factory, push_http, contract_id
                    )

                analyzer = ContractAnalyzer(
                    session_factory,
                    store,
                    AnalysisServices(ocr=ocr, detector=detector, llm=llm, laws=laws),
                    settings.contract_analysis_concurrency,
                    notify,
                )
                try:
                    yield analyzer
                finally:
                    await analyzer.close()


def get_contract_analyzer(request: Request) -> ContractAnalyzer | None:
    return getattr(request.app.state, "contract_analyzer", None)


ContractAnalyzerDep = Annotated[ContractAnalyzer | None, Depends(get_contract_analyzer)]
