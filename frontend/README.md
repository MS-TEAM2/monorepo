# frontend

전지적창업시점의 **웹 화면**입니다. 모바일 앱도 이 화면을 웹뷰로 띄우므로 화면은 여기 하나만 만듭니다.

- 모바일 우선(375px 기준)이고, 브라우저와 앱(웹뷰) 양쪽에서 같은 코드가 돕니다.
- 정적 내보내기(`output: "export"`)로 빌드해 Azure Static Web Apps에 올립니다. 서버 렌더링은 쓰지 않고, 데이터는 브라우저에서 FastAPI를 호출해 가져옵니다.

## 기술 스택

| 구분 | 기술 |
| --- | --- |
| 프레임워크 | Next.js 16 (App Router) · React 19 · TypeScript(strict) |
| 스타일 | Tailwind CSS v4 · shadcn/ui(new-york) · Radix UI · 디자인 토큰(`src/app/globals.css`) |
| 애니메이션·아이콘 | motion · lucide-react |
| API 타입 | openapi-typescript (`docs/api/openapi.yaml`에서 생성) |
| 테스트·검사 | Vitest · ESLint · Prettier |
| 앱 연동 | `@ax/bridge`(`packages/bridge`)로 앱과 메시지를 주고받음 |

## 폴더 구조

```text
frontend/
├── src/
│   ├── app/            라우트 (App Router). explore · diagnose · contract · guide · policy · saved · login …
│   ├── components/
│   │   ├── ui/         shadcn 기본 컴포넌트
│   │   ├── layout/     헤더 · 하단 탭바 · 앱 사이드바 · 뒤로 가기 버튼
│   │   ├── screens/    화면 단위 컴포넌트 (지도, 진단, 계약서 …)
│   │   └── auth/ …     기능별 컴포넌트
│   ├── hooks/          공용 훅 (앱 여부, 시트 드래그 …)
│   └── lib/            순수 로직 · API 클라이언트(`lib/api`) · 브리지(`lib/bridge.ts`)
├── tests/unit/         Vitest 단위 테스트
└── public/             정적 파일
```

## 개발 방법

레포 루트에서 실행합니다.

```bash
pnpm install
pnpm dev                                   # http://localhost:3000
pnpm turbo run lint typecheck test build --filter frontend   # 이 폴더의 전체 검사
pnpm --filter frontend gen:api             # openapi.yaml → src/lib/api/schema.d.ts
```

백엔드는 `uv run uvicorn app.main:app --reload --app-dir backend`로 함께 띄웁니다.

### 규칙 요약

전체 규칙은 [AGENTS.md](./AGENTS.md)에 있습니다.

- **API 타입은 손으로 쓰지 않습니다.** `src/lib/api/schema.d.ts`는 생성 파일이고, 서버 호출은 `src/lib/api/client.ts`를 거칩니다.
- **기본은 서버 컴포넌트**이고 상태·이벤트·브라우저 API가 필요한 곳에만 `"use client"`를 붙입니다.
- **색·모서리·그림자는 `globals.css` 토큰만** 씁니다. 클래스 병합은 `cn()`.
- **순수 로직은 `src/lib`에 두고** `tests/unit`에서 테스트합니다. 동작을 바꾸면 테스트도 함께 바꿉니다.
- **앱(웹뷰) 대응**: 누르는 영역 44×44px 이상, 호버 의존 금지, 입력 글자 16px 이상. 앱 여부는 `useAppInfo()` / `isInApp()`으로 확인하고, 네이티브 기능은 `callApp()` 뒤에 브라우저 대체 동작을 함께 둡니다.
- **화면 전환을 바꿀 때는** 앞뒤 화면이 주고받는 값과 복귀 동작을 확인합니다.
- 새 의존성·프레임워크는 팀 합의 없이 추가하지 않습니다.

### 브리지(웹 ↔ 앱)

앱은 스토어 심사 때문에 늦게 배포됩니다. 브리지 계약을 바꿀 때는 `frontend/src/lib/bridge.ts`와 `mobile/src/lib/bridge-handler.ts`를 같은 PR에서 고치고, 기존 요청은 없애거나 바꾸지 않고 새로 추가합니다.
