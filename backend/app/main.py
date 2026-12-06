from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.gzip import GZipMiddleware

from ai_core.predict import load_model
from app.access_log import AccessLogMiddleware, configure_access_log
from app.auth.router import router as auth_router
from app.checklist.router import router as checklist_router
from app.config import settings
from app.contracts.dependencies import open_contract_analyzer
from app.contracts.router import router as contracts_router
from app.data_status.router import router as data_status_router
from app.db import create_engine, create_session_factory
from app.diagnoses.router import router as diagnoses_router
from app.diagnoses.service import VerifiedSurvivalModel
from app.errors import register_error_handlers
from app.explore.router import router as explore_router
from app.prediction.router import router as prediction_router
from app.push.router import router as push_router
from app.storage import open_temp_file_store
from app.system.router import router as system_router
from app.users.router import router as users_router

API_PREFIX = "/api/v1"
GZIP_MINIMUM_SIZE = 1024
GZIP_LEVEL = 5

configure_access_log()


@asynccontextmanager
async def lifespan(app: FastAPI):
    # 모델은 별도 엔드포인트 없이 이 컨테이너 안에서 서빙한다 (상시 과금 방지).
    path = settings.model_path
    app.state.model = load_model(path) if path.exists() else None
    engine = create_engine(settings.database_url) if settings.database_url else None
    app.state.session_factory = create_session_factory(engine) if engine else None
    try:
        # 생존 모델은 등록한 파일일 때만 읽는다. DB를 조회하지 못해도 서버는 시작한다.
        survival_model = VerifiedSurvivalModel(
            settings.survival_model_path, app.state.session_factory
        )
        await survival_model.check()
        app.state.survival_model = survival_model
        # 계약서 원본을 지우는 API(A02 등)가 쓴다. Blob 클라이언트는 이벤트 루프에 묶여 여기서 연다.
        async with open_temp_file_store(settings) as store:
            app.state.temp_store = store
            # 계약서 분석 작업(A15). DB나 분석 서비스 주소가 없으면 None이고 A15는 503이다.
            async with open_contract_analyzer(
                settings, app.state.session_factory, store
            ) as analyzer:
                app.state.contract_analyzer = analyzer
                yield
    finally:
        if engine:
            await engine.dispose()


app = FastAPI(title="AX Service API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=settings.cors_origin_regex,
    allow_methods=["*"],
    allow_headers=["*"],
)
# 큰 응답(A05 주변 매장은 수백 KB)을 `Accept-Encoding: gzip` 요청에만 압축한다(SCRUM-392). 작은
# 응답은 압축 이득이 적어 그대로 보낸다. 압축은 이벤트 루프에서 하므로 수준을 중간으로 둔다.
app.add_middleware(GZipMiddleware, minimum_size=GZIP_MINIMUM_SIZE, compresslevel=GZIP_LEVEL)
# 마지막에 더한 미들웨어가 가장 바깥이라 CORS 사전 요청까지 기록한다.
app.add_middleware(AccessLogMiddleware)
register_error_handlers(app)

# 도메인 라우터는 여기서만 등록한다.
app.include_router(system_router)
app.include_router(prediction_router, prefix=API_PREFIX)
app.include_router(auth_router, prefix=API_PREFIX)
app.include_router(users_router, prefix=API_PREFIX)
app.include_router(explore_router, prefix=API_PREFIX)
app.include_router(diagnoses_router, prefix=API_PREFIX)
app.include_router(contracts_router, prefix=API_PREFIX)
app.include_router(data_status_router, prefix=API_PREFIX)
app.include_router(checklist_router, prefix=API_PREFIX)
app.include_router(push_router, prefix=API_PREFIX)
