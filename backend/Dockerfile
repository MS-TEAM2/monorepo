# 빌드 컨텍스트는 레포 루트:  docker build -f backend/Dockerfile .
# ai/artifacts/ 의 model.joblib 과 survival.joblib 은 있으면 이미지에 함께 들어간다 (모델을 백엔드 컨테이너에서 서빙).
FROM python:3.13-slim

COPY --from=ghcr.io/astral-sh/uv:latest /uv /bin/uv
WORKDIR /app

# 의존성 레이어: 워크스페이스 구성 파일만 복사해 외부 패키지를 먼저 설치한다.
# 코드만 바뀌면 이 레이어는 캐시를 쓰고 아래 두 줄만 다시 실행된다 (SCRUM-354).
COPY pyproject.toml uv.lock .python-version ./
COPY ai/pyproject.toml ai/pyproject.toml
COPY backend/pyproject.toml backend/pyproject.toml
RUN uv sync --locked --no-dev --package backend --no-install-workspace

COPY ai ai
COPY backend backend
RUN uv sync --locked --no-dev --package backend --no-editable

ENV PATH="/app/.venv/bin:$PATH" \
    MODEL_PATH=/app/ai/artifacts/model.joblib \
    SURVIVAL_MODEL_PATH=/app/ai/artifacts/survival.joblib
EXPOSE 8000
# 기본 접근 로그는 쿼리(인가 코드, 좌표)까지 남겨 끄고 app.access_log가 대신 기록한다.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
