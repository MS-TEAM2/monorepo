# 전지적창업시점

> 서울에서 가게를 열고 싶은 분들을 위한 창업 준비 도우미예요. 상권, 생존 가능성, 월세 손익, 임대차 계약서까지 계약하기 전에 차근차근 확인해 볼 수 있어요.

"이 동네에서 이 업종, 정말 버틸 수 있을까?", "월세를 내고 나면 얼마가 남지?", "계약서에 불리한 조항은 없을까?" 같은 고민을 한곳에서 풀어 갑니다. 웹과 모바일 앱에서 같은 화면으로 쓸 수 있어요.

## 이런 걸 할 수 있어요

아래 화면은 예시 데이터로 만든 개발 화면이에요.

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/images/explore.png" alt="상권 지도 화면" width="240"></td>
    <td align="center" width="33%"><img src="docs/images/diagnose.png" alt="창업 진단 결과 화면" width="240"></td>
    <td align="center" width="33%"><img src="docs/images/contract.png" alt="계약서 검토 결과 화면" width="240"></td>
  </tr>
  <tr>
    <td align="center"><b>상권 지도</b></td>
    <td align="center"><b>창업 진단</b></td>
    <td align="center"><b>계약서 검토</b></td>
  </tr>
</table>

### 🗺️ 상권 지도
지도에서 관심 있는 동네와 업종을 고르면, 주변 매장과 상권 요약을 볼 수 있어요. 마음에 드는 자리는 바로 진단이나 계약서 검토로 이어서 확인할 수 있어요.

### 📈 창업 진단
위치와 업종, 월 비용을 입력하면 1·2·3년 생존 가능성을 서울 같은 업종 평균과 함께 보여 드려요. 월세·인건비 같은 비용을 넣으면 손익분기 매출과 월 손익, 감당할 수 있는 월세도 계산해요.

### 📄 계약서 검토
임대차 계약서를 사진이나 파일로 올리면, 개인정보는 가리고 글자를 읽어서 꼭 확인할 특약을 골라 드려요. 왜 확인해야 하는지 법령 근거와 함께 설명하고, 사장님이 물어볼 질문도 정리해 줘요.

### ✅ 체크리스트
계약부터 개업까지 챙겨야 할 법적 의무와 준비 사항을 업종과 신고 종류별로, 공식 근거와 함께 확인할 수 있어요.

### 📚 지원정책 · 데이터와 한계
창업 지원정책을 모아 보고, 서비스가 어떤 자료를 어느 기준일로 썼는지, 어떤 한계가 있는지도 숨기지 않고 알려 드려요.

> 진단과 계약서 분석은 참고용이에요. 투자 권유나 법률 자문이 아니고, 서비스도 "계약하세요" 또는 "하지 마세요"처럼 단정하지 않아요.

## 구성

```mermaid
flowchart LR
  subgraph Client
    W[웹 · Next.js<br/>정적 내보내기]
    M[앱 · Expo 웹뷰]
  end
  M -- "@ax/bridge 메시지" --- W
  W -- "REST · OpenAPI" --> B[백엔드 · FastAPI]
  B --> DB[(PostgreSQL<br/>+ PostGIS)]
  B --> A[ai_core<br/>생존모델 · 계약서 분석]
  A --> AZ[Azure OCR · PII · OpenAI · 검색]
```

- **화면은 웹 하나만** 만듭니다. 앱은 웹을 띄우는 껍데기에 카메라·알림 같은 네이티브 기능을 더합니다.
- 웹·백엔드·AI는 `docs/api/openapi.yaml`(백엔드 코드에서 생성)을 계약으로 삼아 병렬로 개발합니다.
- 웹은 Azure Static Web Apps, 백엔드는 Azure Container Apps, 모델 학습은 Azure ML로 배포·실행합니다.

## 기술 스택

| 영역 | 기술 |
| --- | --- |
| 웹 | Next.js 16 · React 19 · TypeScript · Tailwind CSS v4 · shadcn/ui · Vitest |
| 앱 | Expo SDK 58 · React Native · react-native-webview · EAS |
| 백엔드 | Python 3.13 · FastAPI · SQLAlchemy(비동기) · Alembic · PostgreSQL + PostGIS |
| AI | scikit-learn · pandas · 생존분석(Kaplan-Meier 기준선 + 연차별 로지스틱) · Azure Document Intelligence · Azure OpenAI |
| 인프라 | Azure(Static Web Apps · Container Apps · Blob Storage · ML · Key Vault) · GitHub Actions |
| 도구 | pnpm · Turborepo · uv · ruff · ESLint · Prettier |

## 폴더 구조

```text
monorepo/
├── frontend/          웹 화면 (Next.js, 정적 내보내기)            → frontend/README.md
├── mobile/            앱 껍데기 (Expo 웹뷰 + 네이티브 기능)          → mobile/README.md
├── packages/bridge/   웹 ↔ 앱 메시지 계약 (@ax/bridge)
├── backend/           FastAPI API + 모델 추론                     → backend/README.md
├── ai/                학습·평가·추론 패키지 ai_core                → ai/README.md
├── docs/              API 명세(openapi.yaml), 기준 문서 안내, 테스트 케이스
├── specs/             기능별 spec → plan → tasks
├── infra/             Azure 리소스 생성 절차
├── .agents/skills/    팀 공용 AI 스킬 (spec, ticket, start, pr 등)
└── .github/workflows/ CI · 배포 · 학습 · 앱 빌드
```

## 시작하기

필요한 것: Node 22 이상, pnpm 10, [uv](https://docs.astral.sh/uv/), git, [gh](https://cli.github.com/). 앱을 볼 때는 휴대폰에 Expo Go.

```bash
git clone https://github.com/MS-TEAM2/monorepo.git && cd monorepo
pnpm install                     # 웹·앱·브리지 의존성 + Git 훅 연결
uv sync --all-packages           # 백엔드·AI 의존성 (Python 3.13 자동 설치)
uv run python -m ai_core.train   # 샘플 모델 학습 → ai/artifacts/model.joblib

uv run uvicorn app.main:app --reload --app-dir backend   # http://localhost:8000/docs
pnpm dev                                                 # http://localhost:3000
pnpm dev:mobile                                          # QR을 휴대폰 Expo Go로 스캔
```

로컬 DB 준비는 [backend/README.md](./backend/README.md), 앱 실행은 [mobile/README.md](./mobile/README.md)를 봅니다.

## 개발 방식

- **스펙 주도 개발**: 기능(에픽)은 `specs/<기능>/`의 `spec.md`(무엇을·왜) → `plan.md`(어떻게) → `tasks.md`(누가)를 승인받은 뒤 Jira 티켓으로 나눕니다.
- **티켓 1개 = 담당자 1명 = 브랜치 1개 = PR 1개**. 브랜치 `feat/SCRUM-12-login`, 커밋 `feat(SCRUM-12): 설명`, 제목 `[SCRUM-12] 설명`. Squash 머지, 사람 승인 1명과 CI 통과가 필요합니다.
- **API 우선**: 백엔드 스키마를 먼저 고치고 명세를 갱신해 같은 PR에 넣으면 프론트와 AI는 명세만 보고 개발합니다.
- **AI 협업**: Claude Code와 Codex가 같은 규칙([AGENTS.md](./AGENTS.md))과 팀 스킬을 씁니다. AI가 같은 실수를 반복하면 주간 회고에서 규칙에 추가합니다.
- **PR 전 검사**: `pnpm check` (JS 전체 + 파이썬 전체 + OpenAPI 일치).

| 목적 | 명령 |
| --- | --- |
| 전체 검사 (PR 전 필수) | `pnpm check` |
| JS 검사 (웹·앱·브리지) | `pnpm check:js` |
| 파이썬 검사 | `pnpm check:py` |
| API 명세 갱신 | `uv run python -m app.export_openapi` 후 `pnpm --filter frontend gen:api` |

규칙 전문은 [AGENTS.md](./AGENTS.md), 기준 문서(Notion) 주소는 [docs/notion.md](./docs/notion.md), 초기 셋업 기록은 [setting.md](./setting.md)에 있습니다.
