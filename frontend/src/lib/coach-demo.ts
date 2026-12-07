/**
 * `둘러보기`(예시로 따라 해보기): 화면마다 예시 데이터로 실제 화면을 오가며 사용법을 알려 준다.
 * 상권 지도는 지도 → 상권 요약 → 진단 입력 → 결과 미리보기, 창업 진단은 입력 → 결과 미리보기,
 * 계약서 검토는 동의 → 예시 계약서 조건 확인 → 반영 결과, 체크리스트는 업종·조건 고르기 → 항목 체크까지 간다.
 * 화면 안에서 끝나지 않으므로 지금 어느 단계인지와 시작 전 저장 값을 이 탭의 sessionStorage 에 둔다
 * (새로고침해도 이어지고, 끝나면 사용자의 원래 값으로 되돌린다).
 * 서버에는 아무것도 보내지 않고, 진단 실행·계약서 업로드 같은 API 호출은 하지 않는다(결과는 예시 값).
 */

import type { CoachPage, CoachStep, CoachStorage, CoachVariant } from "@/lib/coach-marks";

/**
 * 데모 종류. 화면(CoachPage)마다 하나이고, 지도는 로그인 여부에 따라 둘로 나뉜다:
 * 로그인하지 않으면 진단 화면을 쓸 수 없어 상권 요약까지만 보여 준다(explore-short).
 */
export type DemoFlowId = "explore" | "explore-short" | "diagnose" | "contract" | "guide";

/** 단계에 들어갈 때 대신 해 주는 일. 사용자가 누를 버튼이 없는 화면 전환에 쓴다 */
export type DemoAction = "contract-example";

/** 단계 하나. path 는 이 단계를 보여 줄 화면 주소 */
export type DemoStep = CoachStep & { path: string; action?: DemoAction };

/** 예시 상권. 지도·진단에서 이 값을 미리 골라 둔다 */
export const DEMO_EXAMPLE = { dongCode: "11440565", categoryId: "korean", radiusM: 500 } as const;

export const DEMO_PREVIEW_PATH = "/diagnose/preview";

/** 본문의 `%PLACE%` 는 미리 고른 예시 상권 이름(예: 마포 공덕동 · 한식 · 반경 500m)으로 바꿔 보인다 */
export const DEMO_PLACE_TOKEN = "%PLACE%";

export function flowForPage(page: CoachPage, loggedIn: boolean): DemoFlowId {
  if (page === "explore") return loggedIn ? "explore" : "explore-short";
  return page;
}

/** 데모가 끝나면 돌아가는 화면 */
export const DEMO_HOME: Record<DemoFlowId, string> = {
  explore: "/explore",
  "explore-short": "/explore",
  diagnose: "/diagnose",
  contract: "/contract",
  guide: "/guide",
};

/** 예시 상권을 미리 골라 두고 시작하는 데모 */
export function usesExampleSelection(flow: DemoFlowId): boolean {
  return flow === "explore" || flow === "explore-short" || flow === "diagnose";
}

/** 입력 칸을 예시 값으로 채워 두고 시작하는 데모(채워야 다음 단계로 넘어갈 수 있다) */
export function usesExampleForm(flow: DemoFlowId): boolean {
  return flow === "diagnose";
}

/** 시작 전 체크리스트 기록을 치우고 시작하는 데모(기록이 있으면 업종 고르기부터 볼 수 없다) */
export function usesChecklist(flow: DemoFlowId): boolean {
  return flow === "guide";
}

/**
 * 끝난 뒤 화면을 새로 불러와 화면 안에만 있는 상태(동의 체크·고른 단계 등)를 비워야 하는 데모.
 * 계약서는 마치는 곳이 반영 결과라 업로드 칸(동의 체크)이 화면에 없다. 상태만 처음으로 돌리면 업로드 칸이 새로 그려지므로
 * 마칠 때는 새로 불러오지 않는다. 새로 불러오면 결과 → 로딩 → 올리기로 화면이 두 번 뜨고,
 * 로그인 확인 전이라 로그인 버튼이 잠깐 보인다 (SCRUM-372). 중간에 그만두면 동의 체크가 남을 수 있어 새로 불러온다
 */
export function reloadsAfter(flow: DemoFlowId, kind: "finish" | "skip"): boolean {
  if (flow === "contract") return kind === "skip";
  return flow === "guide";
}

/* ───────────── 단계 ───────────── */

const REPORT_STEPS: DemoStep[] = [
  {
    id: "report-summary",
    path: DEMO_PREVIEW_PATH,
    target: "report-summary",
    title: "한눈에 보는 결론",
    body: "3년 생존 추정과 손익분기 매출 같은 핵심 숫자를 맨 위에서 먼저 알려 줘요.",
    placement: "auto",
    waitMs: 4000,
  },
  {
    id: "report-survival",
    path: DEMO_PREVIEW_PATH,
    target: "report-survival",
    title: "생존 가능성",
    body: "3년 생존확률을 먼저 보여 주고, 1·2·3년 변화와 생존에 영향을 준 위험 요인·긍정 요인도 함께 알려 줘요.",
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
];

function exploreMapSteps(variant: CoachVariant): DemoStep[] {
  const panel = variant === "app" ? "아래 창" : "왼쪽 패널";
  return [
    {
      id: "example",
      path: "/explore",
      target: "explore-panel",
      title: "예시 상권을 미리 골라 뒀어요",
      body: `예시 상권(${DEMO_PLACE_TOKEN})으로 ${panel}의 관심 상권·분석 범위·업종을 채웠어요. 직접 쓸 때는 여기서 고르면 돼요. 끝나면 원래 선택으로 되돌려 놓을게요.`,
      placement: "auto",
    },
    {
      id: "analyze",
      path: "/explore",
      target: "explore-analyze",
      title: "이제 분석해 볼까요?",
      body: "골라 둔 조건으로 이 상권을 분석해요. 아래 표시된 버튼을 직접 눌러 보세요.",
      placement: "top",
      advance: "click",
    },
    {
      id: "summary",
      path: "/explore",
      target: "explore-summary",
      title: "상권 요약이 나왔어요",
      body: "고른 기준(반경 또는 행정동)의 매장 수와 개업·폐업을 보여 줘요. 행정동 기준이면 유동인구·추정매출 같은 상권 지표도 함께 볼 수 있어요.",
      placement: "auto",
      waitMs: 4000,
    },
  ];
}

const EXPLORE_DIAGNOSE_STEPS: DemoStep[] = [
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
  ...REPORT_STEPS,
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
const EXPLORE_SHORT_END: DemoStep = {
  id: "done",
  path: "/explore",
  target: null,
  title: "여기까지가 상권 지도예요",
  body: "로그인하면 이 자리를 바로 진단하고, 계약서 검토와 체크리스트까지 이어서 쓸 수 있어요.",
  cta: "마치기",
};

const DIAGNOSE_FLOW: DemoStep[] = [
  {
    id: "steps",
    path: "/diagnose",
    target: "steps",
    title: "세 단계로 끝나요",
    body: "탐색 정보, 월 비용, 초기 비용을 차례로 입력하면 예상 손익과 생존 가능성을 보여 드려요. 입력 칸은 예시 값으로 채워 뒀어요.",
    placement: "bottom",
    waitMs: 4000,
  },
  {
    id: "main",
    path: "/diagnose",
    target: "diagnose-main",
    title: "고른 자리가 이어져요",
    body: `상권지도에서 고른 자리(${DEMO_PLACE_TOKEN})가 여기에 들어와요. 위치와 업종은 지도에서만 바꿀 수 있어요.`,
    placement: "auto",
  },
  {
    id: "next-1",
    path: "/diagnose",
    target: "diagnose-next",
    title: "다음 단계로 넘어가요",
    body: "필수 칸이 비어 있으면 넘어가지 않아요. 눌러서 월 비용으로 가 보세요.",
    placement: "top",
    advance: "click",
  },
  {
    id: "rent",
    path: "/diagnose",
    target: "field:rentMan",
    title: "월 비용을 입력해요",
    body: "월세는 꼭 필요한 값이에요. 관리비와 보증금은 비워 둬도 돼요. 부가세 별도라면 체크해 주세요.",
    placement: "auto",
    waitMs: 3000,
  },
  {
    id: "next-2",
    path: "/diagnose",
    target: "diagnose-next",
    title: "한 단계 더",
    body: "눌러서 운영 비용으로 넘어가 보세요.",
    placement: "top",
    advance: "click",
  },
  {
    id: "labor",
    path: "/diagnose",
    target: "field:laborMan",
    title: "운영 비용과 예상 매출",
    body: "인건비, 기타 고정비, 재료비 비율, 예상 매출을 넣으면 월손익과 손익분기 매출을 계산해요.",
    placement: "auto",
    waitMs: 3000,
  },
  {
    id: "next-3",
    path: "/diagnose",
    target: "diagnose-next",
    title: "마지막 단계로",
    body: "눌러서 초기 비용 단계로 가 보세요.",
    placement: "top",
    advance: "click",
  },
  {
    id: "run",
    path: "/diagnose",
    target: "diagnose-run",
    title: "여기서 진단하기를 눌러요",
    body: "권리금과 시설비를 넣고 누르면 생존 가능성과 손익 결과가 나와요. 지금은 누르지 않고 예시 결과로 볼게요.",
    placement: "top",
    waitMs: 3000,
  },
  {
    id: "preview",
    path: "/diagnose",
    target: "diagnose-preview",
    title: "결과를 미리 볼까요?",
    body: "진단하면 받게 될 결과를 예시로 볼 수 있어요. 눌러 보세요.",
    placement: "bottom",
    advance: "click",
  },
  ...REPORT_STEPS,
  {
    id: "done",
    path: DEMO_PREVIEW_PATH,
    target: null,
    title: "이제 직접 진단해 보세요",
    body: "예시로 채운 값은 모두 원래대로 돌려 놓을게요. 내 자리와 비용을 넣어 진단해 보세요.",
    cta: "진단 입력으로",
  },
];

const CONTRACT_FLOW: DemoStep[] = [
  {
    id: "steps",
    path: "/contract",
    target: "steps",
    title: "세 단계로 정리해 드려요",
    body: "계약서 올리기, 조건 확인, 반영 결과 순서로 진행해요.",
    placement: "bottom",
    waitMs: 4000,
  },
  {
    // 누르면 결과로 바로 넘어가 뒤의 조건 확인 단계를 보여 줄 수 없으므로, 누르게 하지 않고 자리만 알려 준다 (SCRUM-372)
    id: "preview",
    path: "/contract",
    target: "contract-preview",
    title: "결과를 먼저 볼 수도 있어요",
    body: "계약서가 없어도 ‘결과 미리보기’를 누르면 계약서 조건을 손익에 반영한 예시 결과를 바로 볼 수 있어요.",
    placement: "bottom",
    waitMs: 4000,
  },
  {
    id: "consent",
    path: "/contract",
    target: "contract-consent",
    title: "먼저 동의를 눌러 보세요",
    body: "올린 원본은 분석이 끝나면 지워져요. 필수 항목에 동의해야 계약서를 찍거나 골라 올릴 수 있어요.",
    placement: "auto",
    advance: "click",
  },
  {
    id: "submit",
    path: "/contract",
    target: "contract-submit",
    title: "여기서 계약서를 올려요",
    body: "동의하면 계약서를 찍거나 파일로 골라 올릴 수 있어요. 지금은 올리지 않고 예시 계약서로 볼게요.",
    placement: "top",
  },
  {
    id: "terms",
    path: "/contract",
    target: "contract-terms",
    title: "읽어 온 조건을 확인해요",
    body: "보증금, 월세, 계약 기간 같은 조건을 정리해서 보여 줘요. 원문과 비교해 틀리거나 빈 값만 고치면 돼요.",
    placement: "auto",
    action: "contract-example",
    waitMs: 4000,
  },
  {
    id: "apply",
    path: "/contract",
    target: "contract-terms-submit",
    title: "확인한 조건을 반영해 보세요",
    body: "조건이 맞다면 눌러서 결과를 확인해요.",
    placement: "top",
    advance: "click",
  },
  // 반영 결과는 한 장으로 넘기지 않고 실제 결과 화면의 순서대로 하나씩 짚는다
  // (조건 차이 → 손익 전후 → 계산 가정 → 종료 조건 → 꼭 확인할 조항)
  {
    id: "result",
    path: "/contract",
    target: "contract-diff",
    title: "먼저 내 진단과 무엇이 다른지 봐요",
    body: "계약서에서 읽은 보증금·월세·계약 기간을 내 진단 입력과 나란히 보여 줘요. 주황 글자가 계약서 값이고, 손익 계산에 넣지 않는 항목은 따로 적어 줘요.",
    placement: "auto",
    waitMs: 4000,
  },
  {
    id: "result-profit",
    path: "/contract",
    target: "contract-profit",
    title: "계약서대로면 손익이 이렇게 바뀌어요",
    body: "손익분기 매출, 예상 월손익, 중간에 그만두면 생길 손실을 계약 전과 후로 비교해요. 나빠진 만큼을 빨간 배지로 바로 보여 줘요.",
    placement: "auto",
  },
  {
    id: "result-assumptions",
    path: "/contract",
    target: "contract-assumptions",
    title: "어떤 가정으로 계산했는지 적어 뒀어요",
    body: "권리금·시설비는 돌려받지 못하고 보증금은 모두 돌려받는다고 봤어요. 보증금을 못 돌려받으면 손실이 더 커질 수 있다는 점도 함께 알려 줘요.",
    placement: "auto",
  },
  {
    id: "result-exit",
    path: "/contract",
    target: "contract-exit",
    title: "그만두는 시점을 바꿔 계산할 수 있어요",
    body: "내 계약서를 올리면 종료 시점, 남은 의무 기간, 위약금·원상복구비를 바꿔 손실을 다시 계산해요. 미리보기에서는 보기만 할 수 있어요.",
    placement: "auto",
  },
  {
    id: "result-clauses",
    path: "/contract",
    target: "contract-clauses",
    title: "꼭 확인할 조항을 골라 줘요",
    body: "임차인에게 불리할 수 있는 조항을 찾아 이유와 관련 법 조문을 알려 줘요. 계약 전에 집주인에게 물어볼 질문도 정리해 줘요.",
    placement: "auto",
  },
  {
    id: "done",
    path: "/contract",
    target: null,
    title: "이제 직접 올려 보세요",
    body: "예시로 본 내용은 모두 지워지고 처음 상태로 돌아가요. 내 계약서를 찍어 올려 보세요.",
    cta: "마치기",
  },
];

const GUIDE_FLOW: DemoStep[] = [
  {
    id: "steps",
    path: "/guide",
    target: "steps",
    title: "업종부터 골라요",
    body: "업종과 조건을 한 번만 고르면 거기에 맞는 체크리스트를 보여 드려요.",
    placement: "bottom",
    waitMs: 4000,
  },
  {
    id: "choice-category",
    path: "/guide",
    target: "guide-choice",
    title: "내 업종을 골라요",
    body: "업종에 따라 영업신고 종류와 챙길 일이 달라져요. 지금은 한식이 골라져 있어요. 카페·패스트푸드는 신고 종류도 골라야 해요.",
    placement: "auto",
  },
  {
    id: "next-1",
    path: "/guide",
    target: "guide-next",
    title: "다음 단계로 넘어가요",
    body: "골랐다면 눌러서 조건 고르기로 가 보세요.",
    placement: "top",
    advance: "click",
  },
  {
    id: "choice-conditions",
    path: "/guide",
    target: "guide-choice",
    title: "해당하는 조건을 골라요",
    body: "매장에 해당하는 조건을 고르면 필요한 항목만 추려서 보여 줘요. 모르면 비워 두고 넘어가도 돼요.",
    placement: "auto",
    waitMs: 3000,
  },
  {
    id: "next-2",
    path: "/guide",
    target: "guide-next",
    title: "체크리스트를 열어요",
    body: "눌러서 체크리스트를 열어 보세요.",
    placement: "top",
    advance: "click",
  },
  {
    id: "progress",
    path: "/guide",
    target: "guide-progress",
    title: "진행도를 한눈에",
    body: "시기별로 나눈 항목을 몇 개 끝냈는지 보여 줘요. 시기를 눌러 그 시기의 항목으로 갈 수 있어요.",
    placement: "bottom",
    waitMs: 3000,
  },
  {
    id: "item",
    path: "/guide",
    target: "guide-item",
    title: "끝낸 항목을 체크해요",
    body: "항목을 눌러 체크해 보세요. 체크한 기록은 이 기기에 남아서 다음에 이어서 볼 수 있어요.",
    placement: "auto",
    advance: "click",
  },
  {
    id: "done",
    path: "/guide",
    target: null,
    title: "이제 내 체크리스트를 채워 보세요",
    body: "예시로 체크한 기록은 지우고 원래 기록으로 돌려 놓을게요.",
    cta: "마치기",
  },
];

export function demoSteps(flow: DemoFlowId, variant: CoachVariant): readonly DemoStep[] {
  switch (flow) {
    case "explore":
      return [...exploreMapSteps(variant), ...EXPLORE_DIAGNOSE_STEPS];
    case "explore-short":
      return [...exploreMapSteps(variant), EXPLORE_SHORT_END];
    case "diagnose":
      return DIAGNOSE_FLOW;
    case "contract":
      return CONTRACT_FLOW;
    case "guide":
      return GUIDE_FLOW;
  }
}

/* ───────────── 진행 상태(sessionStorage) ───────────── */

export const COACH_DEMO_KEY = "jcs.coach.demo.v2";

const FLOWS: readonly DemoFlowId[] = ["explore", "explore-short", "diagnose", "contract", "guide"];

export type DemoState = {
  flow: DemoFlowId;
  /** 지금 보여 주는 단계 번호 */
  index: number;
  /** 데모 시작 전 지도 선택값(startup-selection 의 저장 문자열). 없으면 선택 없음 */
  snapshot: string | null;
  /** 데모 시작 전 체크리스트 기록(저장 문자열). 체크리스트 데모에서만 쓴다. 없으면 기록 없음 */
  checklist: string | null;
};

/** 저장된 문자열을 진행 상태로 바꾼다. 없거나 모양이 다르면 null */
export function parseDemo(raw: string | null | undefined): DemoState | null {
  try {
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { flow, index, snapshot, checklist } = value as Record<string, unknown>;
    if (typeof flow !== "string" || !FLOWS.includes(flow as DemoFlowId)) return null;
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0) return null;
    if (snapshot !== null && typeof snapshot !== "string") return null;
    if (checklist !== null && typeof checklist !== "string") return null;
    return { flow: flow as DemoFlowId, index, snapshot, checklist };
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
    // 저장소를 못 쓰면 이어하기·되돌리기가 안 된다
  }
}

/** 둘러보기가 진행 중인 동안 `<html>` 에 붙는 표시(components/coach/coach-demo.tsx 가 붙인다). 다른 화면의 안내 창이 끼어들지 않게 한다 */
export const DEMO_ATTRIBUTE = "data-coach-demo";

/** 둘러보기가 진행 중인지. 기본은 지금 문서의 `<html>` 을 본다 */
export function isDemoRunning(
  root: Pick<Element, "hasAttribute"> | null | undefined = globalThis.document?.documentElement,
): boolean {
  return root?.hasAttribute(DEMO_ATTRIBUTE) ?? false;
}

/**
 * 둘러보기 중에는 링크·이동 버튼을 눌러도 화면을 떠나지 않게 기본 동작을 막는다. 막았으면 true.
 * 예시 화면에서 다른 사이트나 화면으로 넘어가면 둘러보기가 끊긴다
 */
export function blockDuringDemo(
  event: Pick<Event, "preventDefault">,
  root?: Pick<Element, "hasAttribute"> | null,
): boolean {
  if (!isDemoRunning(root)) return false;
  event.preventDefault();
  return true;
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
 * - abandon: 데모가 지나지 않는 화면이다(뒤로 가기·다른 탭으로 나감). 원래 값으로 되돌리고 끝낸다.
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
