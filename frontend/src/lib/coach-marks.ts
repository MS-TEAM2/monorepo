/**
 * 화면별 사용법 안내(코치마크). 상권 지도·창업 진단·계약서 검토·체크리스트 첫 방문에 안내 창을 띄우고,
 * `둘러보기`를 누르면 화면의 주요 부분을 차례로 짚어 준다 (components/coach).
 * 안내할 단계, 다시 묻는 규칙, 말풍선 위치 계산은 화면과 분리해 이 파일에 둔다.
 *
 * 다시 묻는 규칙
 * - `다시 보지 않기`를 체크하고 닫거나 둘러보기를 끝까지 마치면 그 화면은 더 묻지 않는다(localStorage).
 * - 체크 없이 닫거나 둘러보기를 중간에 건너뛰면 이번 방문(탭)에서만 숨기고 다음에 또 묻는다(sessionStorage).
 */

export type CoachPage = "explore" | "diagnose" | "contract" | "guide";

/** 웹(넓은 화면, 위쪽 메뉴)과 앱 모양(휴대폰 폭·웹뷰, 하단 탭·떠 있는 버튼)은 화면 구성이 달라 안내를 따로 둔다 */
export type CoachVariant = "web" | "app";

export type CoachPlacement = "top" | "bottom" | "auto";

export type CoachStep = {
  id: string;
  /** 짚을 요소의 `data-coach` 값. 화면에 없거나 보이지 않으면 그 단계는 건너뛴다. null 이면 화면 가운데 카드만 보인다 */
  target: string | null;
  title: string;
  body: string;
  placement?: CoachPlacement;
  /** `click`: 밝게 비춘 요소를 사용자가 직접 눌러야 다음으로 간다(다음 버튼 없음). 기본은 `next` */
  advance?: "next" | "click";
  /** 요소가 나타나길 기다리는 시간(ms). 지나도 없으면 그 단계는 건너뛴다. 예시로 따라 하기에서만 쓴다 */
  waitMs?: number;
  /** 이 단계의 주 버튼 글자. 기본은 `다음`(마지막은 `시작하기`) */
  cta?: string;
};

export type CoachGuide = {
  /** 안내 창 제목 */
  title: string;
  /** 안내 창에서 이 화면으로 할 수 있는 일을 짧게 세 줄로 알린다 */
  lines: readonly [string, string, string];
  steps: Record<CoachVariant, readonly CoachStep[]>;
};

const TABS_APP: CoachStep = {
  id: "tabs",
  target: "tabs",
  title: "다른 기능으로 이어가요",
  body: "지도에서 고른 상권은 진단·계약서·체크리스트로 이어져요. 아래 탭으로 오갈 수 있어요.",
  placement: "top",
};

const NAV_WEB: CoachStep = {
  id: "nav",
  target: "nav",
  title: "다른 기능으로 이어가요",
  body: "지도에서 고른 상권은 진단·계약서·체크리스트로 이어져요. 위쪽 메뉴로 오갈 수 있어요.",
  placement: "bottom",
};

const STEPS_DIAGNOSE = {
  id: "steps",
  target: "steps",
  title: "세 단계로 끝나요",
  body: "탐색 정보, 월 비용, 초기 비용을 차례로 입력하면 예상 손익과 생존 가능성을 보여 드려요.",
  placement: "bottom",
} as const satisfies CoachStep;

const MAIN_DIAGNOSE = {
  id: "main",
  target: "diagnose-main",
  title: "지도에서 고른 자리가 이어져요",
  body: "상권지도에서 동과 업종을 고르면 여기로 돌아와 월 비용부터 이어서 입력해요.",
  placement: "auto",
} as const satisfies CoachStep;

const PREVIEW_DIAGNOSE = {
  id: "preview",
  target: "diagnose-preview",
  title: "결과를 먼저 보고 싶다면",
  body: "입력 전에 예시 결과 화면을 미리 볼 수 있어요. 어떤 결과가 나오는지 감을 잡아 보세요.",
  placement: "bottom",
} as const satisfies CoachStep;

const STEPS_CONTRACT = {
  id: "steps",
  target: "steps",
  title: "올리면 알아서 정리해요",
  body: "계약서 올리기, 조건 확인, 반영 결과 순서로 진행해요.",
  placement: "bottom",
} as const satisfies CoachStep;

const CONSENT_CONTRACT = {
  id: "consent",
  target: "contract-consent",
  title: "먼저 개인정보 동의가 필요해요",
  body: "올린 원본은 분석이 끝나면 지워져요. 필수 항목에 동의해야 계약서를 올릴 수 있어요.",
  placement: "auto",
} as const satisfies CoachStep;

const REPORT_CONTRACT = {
  id: "report",
  target: "contract-report",
  title: "내 진단과 이어서 볼 수 있어요",
  body: "계약서의 조건을 내 진단 손익에 반영해 보여 드려요. 진단 결과로 바로 돌아갈 수도 있어요.",
  placement: "bottom",
} as const satisfies CoachStep;

const STEPS_GUIDE = {
  id: "steps",
  target: "steps",
  title: "업종부터 골라요",
  body: "업종과 조건을 고르면 거기에 맞는 체크리스트를 보여 드려요.",
  placement: "bottom",
} as const satisfies CoachStep;

const CHOICE_GUIDE = {
  id: "choice",
  target: "guide-choice",
  title: "업종과 조건을 골라요",
  body: "업종에 따라 영업신고 종류와 챙길 일이 달라져요. 한 번만 고르면 맞는 체크리스트를 보여 드려요.",
  placement: "auto",
} as const satisfies CoachStep;

const HEADING_GUIDE = {
  id: "heading",
  target: "guide-heading",
  title: "시기별로 정리해 드려요",
  body: "신고 종류에 맞춰 시기별로 챙길 일을 모았어요. 끝낸 항목은 체크해서 진행도를 확인하세요.",
  placement: "bottom",
} as const satisfies CoachStep;

const NEXT_GUIDE = {
  id: "next",
  target: "guide-next",
  title: "골랐다면 다음으로",
  body: "다 골랐다면 누르세요. 체크리스트로 넘어가요.",
  placement: "top",
} as const satisfies CoachStep;

export const COACH_GUIDES: Record<CoachPage, CoachGuide> = {
  explore: {
    title: "상권 지도, 이렇게 써요",
    lines: [
      "관심 상권·업종·반경을 고르면 주변 매장이 지도에 나타나요",
      "분석하기를 누르면 상권 요약과 분석 결과를 볼 수 있어요",
      "마음에 드는 자리는 진단·계약서 검토로 이어가요",
    ],
    steps: {
      app: [
        {
          id: "panel",
          target: "explore-panel",
          title: "여기서 시작해요",
          body: "관심 상권, 업종, 분석반경을 고르면 주변 매장이 지도에 나타나요. 창을 위로 끌면 더 넓게 볼 수 있어요.",
          placement: "top",
        },
        {
          id: "analyze",
          target: "explore-analyze",
          title: "골랐다면 분석하기",
          body: "세 가지를 고르고 누르면 이 상권의 요약과 분석 결과를 보여 드려요.",
          placement: "top",
        },
        {
          id: "map",
          target: "explore-map",
          title: "지도를 길게 눌러 보세요",
          body: "원하는 자리를 길게 누르면 그곳이 관심 상권이 돼요. × 로 표시된 곳은 1년 안에 문을 닫은 매장이에요.",
          placement: "bottom",
        },
        {
          id: "locate",
          target: "explore-locate",
          title: "내 위치로 이동",
          body: "지금 있는 곳 근처의 상권을 바로 볼 수 있어요.",
          placement: "top",
        },
        TABS_APP,
      ],
      web: [
        {
          id: "panel",
          target: "explore-panel",
          title: "여기서 시작해요",
          body: "관심 상권, 업종, 분석반경을 고르면 주변 매장이 지도에 나타나요.",
          placement: "auto",
        },
        {
          id: "analyze",
          target: "explore-analyze",
          title: "골랐다면 분석하기",
          body: "세 가지를 고르고 누르면 이 상권의 요약과 분석 결과를 보여 드려요.",
          placement: "auto",
        },
        {
          id: "map",
          target: "explore-map",
          title: "지도를 길게 눌러 보세요",
          body: "원하는 자리를 길게 누르면 그곳이 관심 상권이 돼요. × 로 표시된 곳은 1년 안에 문을 닫은 매장이에요.",
          placement: "auto",
        },
        {
          id: "locate",
          target: "explore-locate",
          title: "내 위치로 이동",
          body: "지금 있는 곳 근처의 상권을 바로 볼 수 있어요.",
          placement: "top",
        },
        NAV_WEB,
      ],
    },
  },
  diagnose: {
    title: "창업 진단, 이렇게 써요",
    lines: [
      "상권지도에서 고른 자리와 업종이 여기로 이어져요",
      "월 비용과 초기 비용을 차례로 입력해요",
      "예상 손익과 생존 가능성 결과를 받아 보세요",
    ],
    steps: {
      app: [STEPS_DIAGNOSE, MAIN_DIAGNOSE, PREVIEW_DIAGNOSE, TABS_APP],
      web: [STEPS_DIAGNOSE, MAIN_DIAGNOSE, PREVIEW_DIAGNOSE, NAV_WEB],
    },
  },
  contract: {
    title: "계약서 검토, 이렇게 써요",
    lines: [
      "임대차 계약서를 찍거나 파일로 올려요",
      "보증금·월세·특약 같은 조건을 정리해 드려요",
      "내 진단 손익에 반영한 결과까지 확인해요",
    ],
    steps: {
      app: [
        STEPS_CONTRACT,
        CONSENT_CONTRACT,
        {
          id: "submit",
          target: "contract-submit",
          title: "찍거나 골라서 올려요",
          body: "동의한 뒤 계약서를 찍거나 사진·파일에서 골라 올리면 분석이 시작돼요.",
          placement: "top",
        },
        REPORT_CONTRACT,
      ],
      web: [
        STEPS_CONTRACT,
        CONSENT_CONTRACT,
        {
          id: "submit",
          target: "contract-submit",
          title: "파일을 골라 올려요",
          body: "동의한 뒤 계약서 파일을 골라 올리면 분석이 시작돼요.",
          placement: "top",
        },
        REPORT_CONTRACT,
      ],
    },
  },
  guide: {
    title: "체크리스트, 이렇게 써요",
    lines: [
      "업종과 조건을 한 번만 고르면 돼요",
      "신고 종류에 맞는 체크리스트를 시기별로 보여 줘요",
      "끝낸 항목은 체크하며 진행도를 확인해요",
    ],
    steps: {
      app: [STEPS_GUIDE, CHOICE_GUIDE, NEXT_GUIDE, HEADING_GUIDE, TABS_APP],
      web: [STEPS_GUIDE, CHOICE_GUIDE, NEXT_GUIDE, HEADING_GUIDE, NAV_WEB],
    },
  },
};

/** 안내가 있는 화면의 주소. 하위 화면(/contract/result 등)과 다른 화면은 없다. 첫 화면(/)은 상권 지도다 */
const PAGE_PATHS: Readonly<Record<string, CoachPage>> = {
  "/": "explore",
  "/explore": "explore",
  "/diagnose": "diagnose",
  "/contract": "contract",
  "/guide": "guide",
};

export function coachPageFor(pathname: string | null | undefined): CoachPage | null {
  if (!pathname) return null;
  const trimmed = pathname.replace(/\.html$/, "").replace(/\/+$/, "");
  return PAGE_PATHS[trimmed === "" ? "/" : trimmed] ?? null;
}

/* ───────────── 저장: 다시 묻는 규칙 ───────────── */

export const COACH_HIDDEN_KEY = "jcs.coach.hidden.v1";
export const COACH_SNOOZE_KEY = "jcs.coach.snooze.v1";

export type CoachStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function isPage(value: unknown): value is CoachPage {
  return typeof value === "string" && Object.hasOwn(COACH_GUIDES, value);
}

function readPages(storage: CoachStorage | null | undefined, key: string): CoachPage[] {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return [];
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter(isPage) : [];
  } catch {
    return [];
  }
}

function writePages(storage: CoachStorage | null | undefined, key: string, pages: CoachPage[]): void {
  try {
    storage?.setItem(key, JSON.stringify(pages));
  } catch {
    // 저장소를 못 쓰는 환경(사생활 보호 모드 등)에서는 이번 화면에서만 동작한다
  }
}

function add(storage: CoachStorage | null | undefined, key: string, page: CoachPage): void {
  const pages = readPages(storage, key);
  if (!pages.includes(page)) writePages(storage, key, [...pages, page]);
}

export function isCoachHidden(page: CoachPage, local: CoachStorage | null | undefined): boolean {
  return readPages(local, COACH_HIDDEN_KEY).includes(page);
}

/** 첫 방문 안내를 지금 물어야 하는지. 다시 보지 않기·끝까지 본 화면과, 이번 방문에서 이미 닫은 화면은 묻지 않는다 */
export function shouldOfferCoach(
  page: CoachPage,
  { local, session }: { local: CoachStorage | null | undefined; session: CoachStorage | null | undefined },
): boolean {
  return !isCoachHidden(page, local) && !readPages(session, COACH_SNOOZE_KEY).includes(page);
}

/** `다시 보지 않기`·둘러보기 완료: 이 화면은 더 묻지 않는다 */
export function hideCoach(page: CoachPage, local: CoachStorage | null | undefined): void {
  add(local, COACH_HIDDEN_KEY, page);
}

/** 체크 없이 닫음·중간에 건너뜀: 이번 방문에서만 숨기고 다음 방문에 또 묻는다 */
export function snoozeCoach(page: CoachPage, session: CoachStorage | null | undefined): void {
  add(session, COACH_SNOOZE_KEY, page);
}

/** `다시 보지 않기`를 풀어 다음 방문에 다시 묻게 한다 */
export function unhideCoach(page: CoachPage, local: CoachStorage | null | undefined): void {
  const pages = readPages(local, COACH_HIDDEN_KEY);
  // 숨겨 둔 적이 없으면 저장소를 건드리지 않는다
  if (!pages.includes(page)) return;
  writePages(
    local,
    COACH_HIDDEN_KEY,
    pages.filter((p) => p !== page),
  );
}

/** 모든 화면의 안내 기록(다시 보지 않기·끝까지 봄·이번 방문에서 닫음)을 지워 다음에 각 화면에 들어가면 다시 묻게 한다 */
export function resetCoach(local: CoachStorage | null | undefined, session: CoachStorage | null | undefined): void {
  try {
    local?.removeItem(COACH_HIDDEN_KEY);
    session?.removeItem(COACH_SNOOZE_KEY);
  } catch {
    // 저장소를 못 쓰면 지울 것도 없다
  }
}

/* ───────────── 말풍선 위치 ───────────── */

export type Rect = { top: number; left: number; width: number; height: number };
export type Size = { width: number; height: number };

/** 짚는 요소 둘레를 pad 만큼 넓히되 화면 밖으로 나가지 않게 한다 */
export function padRect(rect: Rect, pad: number, viewport: Size): Rect {
  const left = Math.max(0, rect.left - pad);
  const top = Math.max(0, rect.top - pad);
  const right = Math.min(viewport.width, rect.left + rect.width + pad);
  const bottom = Math.min(viewport.height, rect.top + rect.height + pad);
  return { top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

export type CardPlacement = {
  top: number;
  left: number;
  /** 말풍선이 짚는 요소의 위(top)·아래(bottom)에 붙었는지. 둘 다 못 붙으면 화면 안쪽(inside) */
  side: "top" | "bottom" | "inside";
  /** 말풍선 왼쪽 끝에서 화살표 중심까지의 거리 */
  arrowLeft: number;
};

/**
 * 말풍선 위치를 정한다. 원하는 쪽(placement)에 들어가면 거기에, 아니면 반대쪽에 둔다.
 * 위아래 모두 자리가 없으면(요소가 화면 대부분을 덮는 경우) 화면 안쪽 아래에 올린다.
 * 가로는 요소 가운데에 맞추되 화면 가장자리 margin 안으로 묶는다.
 */
export function placeCard({
  target,
  viewport,
  card,
  placement = "auto",
  gap = 14,
  margin = 12,
}: {
  target: Rect;
  viewport: Size;
  card: Size;
  placement?: CoachPlacement;
  gap?: number;
  margin?: number;
}): CardPlacement {
  const above = target.top - margin;
  const below = viewport.height - (target.top + target.height) - margin;
  const fitsTop = above >= card.height + gap;
  const fitsBottom = below >= card.height + gap;

  let side: CardPlacement["side"];
  if (placement === "top") side = fitsTop ? "top" : fitsBottom ? "bottom" : "inside";
  else if (placement === "bottom") side = fitsBottom ? "bottom" : fitsTop ? "top" : "inside";
  else if (fitsBottom || fitsTop) side = below >= above ? (fitsBottom ? "bottom" : "top") : fitsTop ? "top" : "bottom";
  else side = "inside";

  const maxLeft = Math.max(margin, viewport.width - card.width - margin);
  const centerX = target.left + target.width / 2;
  const left = Math.min(maxLeft, Math.max(margin, centerX - card.width / 2));
  const arrowLeft = Math.min(card.width - 22, Math.max(22, centerX - left));

  const maxTop = Math.max(margin, viewport.height - card.height - margin);
  let top: number;
  if (side === "top") top = target.top - gap - card.height;
  else if (side === "bottom") top = target.top + target.height + gap;
  else top = maxTop;
  top = Math.min(maxTop, Math.max(margin, top));

  return { top, left, side, arrowLeft };
}
