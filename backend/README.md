# backend

전지적창업시점의 **API 서버**입니다. 상권 요약, 창업 진단(생존·손익), 계약서 분석, 체크리스트, 로그인·푸시를 제공하고, `ai_core` 패키지로 모델 추론과 계약서 분석을 호출합니다.

## 기술 스택

| 구분 | 기술 |
| --- | --- |
| 언어·프레임워크 | Python 3.13 · FastAPI · Uvicorn |
| 데이터베이스 | PostgreSQL + PostGIS · SQLAlchemy 2(비동기, `AsyncSession`) · psycopg 3 · Alembic |
| 인증 | 소셜 로그인 + 세션 토큰(PyJWT) |
| 외부 연동 | Azure Blob Storage · Azure Identity · httpx(비동기) · pypdf |
| 검사 | ruff · pytest · OpenAPI 명세 일치 검사 |
| 배포 | Docker → Azure Container Apps (scale-to-zero) |

## 폴더 구조

기능(도메인)마다 폴더 하나를 둡니다.

```text
backend/
├── app/
│   ├── main.py          앱 생성, 라우터 등록만
│   ├── config.py        Settings (환경 변수)
│   ├── db.py · deps.py  비동기 엔진·세션, 공통 의존성
│   ├── errors.py        AppError, 공통 오류 응답
│   ├── auth/            로그인·로그아웃·세션
│   ├── users/           내 정보·탈퇴·내 데이터 삭제
│   ├── explore/         업종·행정동·매장·상권 요약
│   ├── diagnoses/       진단·손익·대안 동네·비교
│   ├── contracts/       계약서 분석·조건 반영
│   ├── checklist/       체크리스트 기록
│   ├── data_status/     수집 이력과 기준일
│   ├── push/            푸시 알림
│   ├── storage/ jobs/   임시 원본 저장, 예약·정리 작업
│   └── <도메인>/        router · schemas · service · models · calculations
├── migrations/          Alembic 마이그레이션
├── tests/<도메인>/      도메인별 테스트
└── Dockerfile · deploy/
```

도메인 안의 파일은 역할이 정해져 있고 `tests/test_conventions.py`가 지킵니다.

| 파일 | 하는 일 | 하지 않는 일 |
| --- | --- | --- |
| `router.py` | 입력·인증·응답 선언, service 호출 | SQL, 계산 |
| `schemas.py` | 요청·응답 pydantic 모델 | DB·FastAPI import |
| `service.py` | 업무 규칙, 쿼리, 트랜잭션 | FastAPI import |
| `models.py` | SQLAlchemy 테이블 | pydantic·FastAPI import |
| `calculations.py` | 손익 같은 순수 계산 | DB·네트워크 |

## 개발 방법

레포 루트에서 실행합니다.

```bash
uv sync --all-packages
uv run uvicorn app.main:app --reload --app-dir backend   # http://localhost:8000/docs
pnpm check:py                                            # ruff + pytest + 명세 일치
```

### 로컬 DB

```bash
docker run --name ax-pg -e POSTGRES_PASSWORD=dev -p 5432:5432 -d postgis/postgis:18-3.6
echo 'DATABASE_URL=postgresql://postgres:dev@localhost:5432/postgres' > backend/.env
uv run alembic -c backend/alembic.ini upgrade head
```

접속 주소는 `DATABASE_URL` 환경 변수로만 주고, 비밀 값은 코드·로그에 두지 않습니다(배포에서는 Key Vault). 마이그레이션 테스트에는 같은 주소를 `TEST_DATABASE_URL`로 줍니다.

| 목적 | 명령 |
| --- | --- |
| 최신까지 적용 | `uv run alembic -c backend/alembic.ini upgrade head` |
| 한 단계 되돌리기 | `uv run alembic -c backend/alembic.ini downgrade -1` |
| 새 리비전 만들기 | `uv run alembic -c backend/alembic.ini revision -m "설명"` |

### API를 바꿀 때

1. 기준 문서(Notion API 명세서·테이블 정의서)를 읽습니다. 주소는 [docs/notion.md](../docs/notion.md).
2. 스키마와 라우트를 먼저 고칩니다. 모든 라우트에 `response_model`을, 오류에는 `error_responses(...)`를 붙입니다.
3. 명세를 갱신해 같은 PR에 넣습니다.
   ```bash
   uv run python -m app.export_openapi
   pnpm --filter frontend gen:api
   ```
4. 라우트마다 정상 1개, 실패 1개 이상(보호 라우트는 401·다른 사용자 404 포함)을 테스트합니다.

### 규칙 요약

전체 규칙은 [AGENTS.md](./AGENTS.md)에 있습니다.

- DB는 `DbSession`만 쓰고 `await`합니다. CPU를 쓰는 동기 작업(모델 추론, PDF 해석)은 `asyncio.to_thread`로 넘깁니다.
- 오류는 `AppError(status, code, detail)`만 던집니다.
- 사용자 자료는 **본인 소유 + 삭제 요청 없음 + 만료 전**을 한 쿼리로 조회하고, 어긋나면 404를 줍니다.
- 금액은 정수로 계산합니다. 토큰·좌표·주소·계약서 내용은 로그에 남기지 않습니다.
- 배포는 새 코드보다 먼저 `alembic upgrade head`를 적용하므로, 이전 코드가 새 스키마로도 동작해야 합니다.
