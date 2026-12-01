/**
 * `예시로 따라 해보기`: 예시 상권으로 지도 → 상권 요약 → 진단 입력 → 진단 결과 미리보기까지 실제 화면을 오가며 설명한다.
 * 화면 안에서 끝나는 첫 방문 안내(lib/coach-marks)와 달리 화면을 넘나들므로, 지금 어느 단계인지와 시작 전 지도 선택값을
 * 이 탭의 sessionStorage 에 둔다(새로고침해도 이어지고, 끝나면 사용자의 원래 선택으로 되돌린다).
 * 서버에는 아무것도 보내지 않고, 진단 실행 같은 API 호출은 하지 않는다(결과 미리보기는 예시 값).
 */

import type { CoachStep, CoachStorage, CoachVariant } from "@/lib/coach-marks";

export type DemoFlowId = "full" | "short";

/** 단계 하나. path 는 이 단계를 보여 줄 화면 주소 */
export type DemoStep = CoachStep & { path: string };

/** 예시 상권. 지도에서 이 값을 미리 골라 둔다 */
export const DEMO_EXAMPLE = { dongCode: "11440565", categoryId: "korean", radiusM: 500 } as const;

export const DEMO_PREVIEW_PATH = "/diagnose/preview";
/** 데모가 끝나면 돌아가는 화면 */
export const DEMO_HOME_PATH = "/explore";

/** 본문의 `%PLACE%` 는 미리 고른 예시 상권 이름(예: 마포 공덕동 · 한식 · 반경 500m)으로 바꿔 보인다 */
export const DEMO_PLACE_TOKEN = "%PLACE%";

function mapSteps(variant: CoachVariant): DemoStep[] {
  const panel = variant === "app" ? "아래 창" : "왼쪽 패널";
  return [
    {
      id: "example",
      path: "/explore",
      target: "explore-panel",
      title: "예시 상권을 미리 골라 뒀어요",
      body: `${DEMO_PLACE_TOKEN}으로 ${panel}의 관심 상권·업종·반경을 채웠어요. 직접 쓸 때는 여기서 고르면 돼요. 끝나면 원래 선택으로 되돌려 놓을게요.`,
      placement: "auto",
    },
    {
      id: "analyze",
      path: "/explore",
      target: "explore-analyze",
      title: "분석하기를 눌러 보세요",
      body: "골라 둔 조건으로 이 상권을 분석해요. 빛나는 버튼을 직접 눌러 보세요.",
      placement: "top",
      advance: "click",
    },
    {
      id: "summary",
      path: "/explore",
      target: "explore-summary",
      title: "상권 요약이 나왔어요",
      body: "고른 반경 안의 매장 수와 폐업, 행정동 기준 유동인구·개업률·폐업률을 볼 수 있어요. 탭을 바꿔 기준을 비교해 보세요.",
      placement: "auto",
      waitMs: 4000,
    },
  ];
}

const DIAGNOSE_STEPS: DemoStep[] = [
  {
    id: "go-diagnose",
    path: "/explore",
    target: "explore-go-diagnose",
    title: "이 자리를 진단해 볼까요?",
    body: "마음에 든 자리는 바로 진단으로 이어갈 수 있어요. 눌러서 이어가 보세요.",
    placement: "top",
    advance: "click",
  },
  {
    id: "diagnose-main",
    path: "/diagnose",
    target: "diagnose-main",
    title: "고른 자리가 그대로 이어져요",
    body: "지도에서 고른 상권과 업종이 입력 화면에 들어와 있어요. 여기서 월 비용과 초기 비용을 입력하면 진단 결과가 나와요.",
    placement: "auto",
    waitMs: 4000,
  },
  {
    id: "preview",
    path: "/diagnose",
    target: "diagnose-preview",
    title: "결과를 먼저 볼까요?",
    body: "입력하기 전에 어떤 결과를 받는지 예시로 볼 수 있어요. 눌러 보세요.",
    placement: "bottom",
    advance: "click",
  },
  {
    id: "report-summary",
    path: DEMO_PREVIEW_PATH,
    target: "report-summary",
    title: "한눈에 보는 결론",
    body: "1년 생존 추정과 손익분기 매출 같은 핵심 숫자를 맨 위에서 먼저 알려 줘요.",
    placement: "auto",
    waitMs: 4000,
  },
  {
    id: "report-survival",
    path: DEMO_PREVIEW_PATH,
    target: "report-survival",
    title: "생존 가능성",
    body: "1·2·3년 생존확률을 막대로 보여 주고, 생존에 영향을 준 위험 요인과 긍정 요인도 함께 알려 줘요.",
    placement: "auto",
  },
  {
    id: "report-profit",
    path: DEMO_PREVIEW_PATH,
    target: "report-profit",
    title: "월세에 따른 손익",
    body: "월세를 바꿔 보면 월손익이 달라져요. 생존확률은 그대로이고 바뀌는 건 손익뿐이에요.",
    placement: "auto",
  },
  {
    id: "done",
    path: DEMO_PREVIEW_PATH,
    target: null,
    title: "이제 직접 해 보세요",
    body: "지도에서 내 상권을 골라 분석하고, 진단 결과까지 이어가 보세요. 계약서 검토와 체크리스트도 같은 방법으로 쓸 수 있어요.",
    cta: "지도에서 시작하기",
  },
];

/** 로그인하지 않으면 진단 화면은 쓸 수 없어, 상권 요약까지만 보여 주고 마친다 */
const SHORT_END: DemoStep = {
  id: "done",
  path: "/explore",
  target: null,
  title: "여기까지가 상권 지도예요",
  body: "로그인하면 이 자리를 바로 진단하고, 계약서 검토와 체크리스트까지 이어서 쓸 수 있어요.",
  cta: "마치기",
};

export function demoSteps(flow: DemoFlowId, variant: CoachVariant): readonly DemoStep[] {
  return flow === "full" ? [...mapSteps(variant), ...DIAGNOSE_STEPS] : [...mapSteps(variant), SHORT_END];
}

/** 이 데모가 지나는 화면 주소들 */
export function demoPaths(flow: DemoFlowId, variant: CoachVariant): ReadonlySet<string> {
  return new Set(demoSteps(flow, variant).map((step) => step.path));
}

/* ───────────── 진행 상태(sessionStorage) ───────────── */

export const COACH_DEMO_KEY = "jcs.coach.demo.v1";

export type DemoState = {
  flow: DemoFlowId;
  /** 지금 보여 주는 단계 번호 */
  index: number;
  /** 데모 시작 전 지도 선택값(startup-selection 의 저장 문자열). 없으면 선택 없음 */
  snapshot: string | null;
};

/** 저장된 문자열을 진행 상태로 바꾼다. 없거나 모양이 다르면 null */
export function parseDemo(raw: string | null | undefined): DemoState | null {
  try {
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { flow, index, snapshot } = value as Record<string, unknown>;
    if ((flow !== "full" && flow !== "short") || typeof index !== "number" || !Number.isInteger(index) || index < 0) {
      return null;
    }
    if (snapshot !== null && typeof snapshot !== "string") return null;
    return { flow, index, snapshot };
  } catch {
    return null;
  }
}

export function readDemo(storage: CoachStorage | null | undefined): DemoState | null {
  try {
    return parseDemo(storage?.getItem(COACH_DEMO_KEY));
  } catch {
    return null;
  }
}

export function writeDemo(storage: CoachStorage | null | undefined, state: DemoState): void {
  try {
    storage?.setItem(COACH_DEMO_KEY, JSON.stringify(state));
  } catch {
    // 저장소를 못 쓰면 이어하기·되돌리기가 안 되므로, 호출하는 쪽은 시작하기 전에 쓸 수 있는지 먼저 확인한다
  }
}

export function clearDemo(storage: CoachStorage | null | undefined): void {
  try {
    storage?.removeItem(COACH_DEMO_KEY);
  } catch {
    // 지울 것이 없다
  }
}

/**
 * 화면 주소가 바뀌었을 때 데모를 이어갈지 정한다.
 * - resume: 지금 단계가 이 화면의 것이거나, 다음 화면으로 넘어가는 중이다(요소가 나타나길 기다린다).
 * - abandon: 데모가 지나지 않는 화면이다(뒤로 가기·다른 탭으로 나감). 원래 선택으로 되돌리고 끝낸다.
 * 단계의 화면과 같은 주소면 그대로 이어가고, 다음 단계의 화면으로 가는 중이어도 이어간다. 그 밖의 흐름 속 화면은 건너뛴 것이므로 끝낸다.
 */
export function resolveDemoRoute(steps: readonly DemoStep[], index: number, pathname: string): "resume" | "abandon" {
  const current = steps[index];
  if (!current) return "abandon";
  const path = pathname.replace(/\.html$/, "").replace(/\/+$/, "") || "/";
  if (current.path === path) return "resume";
  // 이 단계의 요소를 누르면 다음 화면으로 넘어가므로, 바로 다음 단계의 화면이면 이동 중이다
  if (steps[index + 1]?.path === path) return "resume";
  return "abandon";
}
