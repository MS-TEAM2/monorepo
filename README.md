# 전지적창업시점

> 서울에서 외식업을 준비하는 예비창업자를 위한 **상권 · 생존 · 손익 · 계약서 확인** 서비스

고른 동네와 업종이 얼마나 버티는지, 월세를 내고 나면 얼마가 남는지, 계약서에 불리한 조항은 없는지를 계약 전에 한 번에 확인합니다. 웹과 모바일 앱(웹뷰)에서 같은 화면으로 쓸 수 있습니다.

## 무엇을 할 수 있나요

| 기능 | 설명 |
| --- | --- |
| 상권 지도 | 지도에서 동네와 업종을 고르면 인허가·상권 자료로 상권을 요약해 보여 줍니다 |
| 창업 진단 | 위치·업종·면적으로 12·24·36개월 생존확률과 서울 같은 업종 기준선, 요인과 한계를 보여 줍니다 |
| 월세 손익 | 월세·인건비·고정비·변동비율을 넣어 손익분기 매출, 예상 월손익, 감당 가능한 월세를 계산합니다 |
| 계약서 검토 | 계약서를 올리면 개인정보를 가리고(마스킹), 글자를 읽어(OCR), 특약과 위험 조항을 찾아 법령 근거와 함께 안내합니다 |
| 체크리스트 | 계약부터 개업까지 확인할 법적 의무와 준비 사항을 업종·신고 종류별로 공식 근거와 함께 보고 기록합니다 |
| 지원정책 · 데이터 · 한계 | 지원정책을 모아 보고, 사용한 자료의 기준일과 한계를 공개합니다 |

진단과 계약서 분석은 참고 자료이며 투자 권유나 법률 자문이 아닙니다. 서비스도 `계약하세요`, `하지 마세요`처럼 단정하지 않습니다.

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
├── mobile/            앱 껍데기 (Expo 웹뷰 + 네이티브 기능)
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

로컬 DB와 실기기 확인은 [backend/README.md](./backend/README.md), [docs/local-device-testing.md](./docs/local-device-testing.md)를 봅니다.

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

## 팀

7인 팀이 함께 만들었습니다. 주 담당 영역은 커밋 기록(2026-12 기준)에서 가장 많이 기여한 폴더를 기준으로 적었습니다.

| 이름 | GitHub | 주 담당 영역 |
| --- | --- | --- |
| 조정택 | [@JeongTaekCho](https://github.com/JeongTaekCho) | 백엔드 · 프론트엔드 · 앱 |
| 임연화 | [@yeonhwa55](https://github.com/yeonhwa55) | 프론트엔드 |
| Park Junese | [@agotoa-ship-it](https://github.com/agotoa-ship-it) | 프론트엔드 |
| 구형모 | [@ghm0629](https://github.com/ghm0629) | 프론트엔드 |
| 문병훈 | [@mbh1440](https://github.com/mbh1440) | 백엔드 |
| Curt | [@CurtTJLee](https://github.com/CurtTJLee) | AI · 스펙 |
| hama | [@hama1358](https://github.com/hama1358) | AI |
