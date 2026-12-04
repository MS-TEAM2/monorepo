/**
 * 화면별 사용법 안내(코치마크). 상권 지도·창업 진단·계약서 검토·체크리스트에 들어가면 안내 창을 먼저 띄우고,
 * `둘러보기`를 누르면 예시로 실제 화면을 오가며 따라 해 본다 (lib/coach-demo, components/coach).
 * 안내 창을 다시 띄울지, 안내 대상 화면 주소, 말풍선 위치 계산은 화면과 분리해 이 파일에 둔다.
 *
 * 다시 묻는 규칙: `다시 보지 않기`를 체크하고 닫거나 둘러보기를 시작해야만 그 화면은 더 묻지 않는다(localStorage).
 * 체크하지 않으면 닫거나 끝까지 봐도 그 화면에 들어올 때마다 계속 묻는다.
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
  /** advance:"click" 단계에서 누를 버튼의 이름. 안내 카드에 `‘이름’ 버튼을 눌러 보세요`로 적어 어떤 버튼인지 알려 준다 */
  tap?: string;
};

export type CoachGuide = {
  /** 안내 창 제목 */
  title: string;
  /** 안내 창에서 이 화면으로 할 수 있는 일을 짧게 세 줄로 알린다 */
  lines: readonly [string, string, string];
};

export const COACH_GUIDES: Record<CoachPage, CoachGuide> = {
  explore: {
    title: "상권 지도, 이렇게 써요",
    lines: [
      "관심 상권·분석 범위·업종을 고르면 주변 매장이 지도에 나타나요",
      "분석하기를 누르면 상권 요약과 분석 결과를 볼 수 있어요",
      "마음에 드는 자리는 진단·계약서 검토로 이어가요",
    ],
  },
  diagnose: {
    title: "창업 진단, 이렇게 써요",
    lines: [
      "상권지도에서 고른 자리와 업종이 여기로 이어져요",
      "월 비용과 초기 비용을 차례로 입력해요",
      "예상 손익과 생존 가능성 결과를 받아 보세요",
    ],
  },
  contract: {
    title: "계약서 검토, 이렇게 써요",
    lines: [
      "임대차 계약서를 찍거나 파일로 올려요",
      "보증금·월세·특약 같은 조건을 정리해 드려요",
      "내 진단 손익에 반영한 결과까지 확인해요",
    ],
  },
  guide: {
    title: "체크리스트, 이렇게 써요",
    lines: [
      "업종과 조건을 한 번만 고르면 돼요",
      "신고 종류에 맞는 체크리스트를 시기별로 보여 줘요",
      "끝낸 항목은 체크하며 진행도를 확인해요",
    ],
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
/** `나중에`로 이번 방문 동안 접어 둔 화면(sessionStorage). 앱·브라우저를 새로 열면 다시 묻는다 (SCRUM-333) */
export const COACH_LATER_KEY = "jcs.coach.later.v1";
/** 예시로 따라 해보기가 막 끝났음을 알리는 표시(시각). 끝난 직후 돌아간 화면에서 안내 창이 또 뜨지 않게 한다 */
export const COACH_AFTER_DEMO_KEY = "jcs.coach.after-demo.v1";
/** 데모가 끝난 뒤 안내 창을 다시 띄우지 않는 시간(ms) */
const AFTER_DEMO_MS = 20_000;

export type CoachStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function isPage(value: unknown): value is CoachPage {
  return typeof value === "string" && Object.hasOwn(COACH_GUIDES, value);
}

function readPages(storage: CoachStorage | null | undefined, key: string = COACH_HIDDEN_KEY): CoachPage[] {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return [];
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter(isPage) : [];
  } catch {
    return [];
  }
}

function writePages(
  storage: CoachStorage | null | undefined,
  pages: CoachPage[],
  key: string = COACH_HIDDEN_KEY,
): void {
  try {
    storage?.setItem(key, JSON.stringify(pages));
  } catch {
    // 저장소를 못 쓰는 환경(사생활 보호 모드 등)에서는 이번 화면에서만 동작한다
  }
}

export function isCoachHidden(page: CoachPage, local: CoachStorage | null | undefined): boolean {
  return readPages(local).includes(page);
}

/**
 * 안내 창을 지금 띄워야 하는지. `다시 보지 않기`를 한 화면은 더 묻지 않고,
 * `나중에`로 접은 화면은 이번 방문(같은 탭) 동안만 묻지 않는다
 */
export function shouldOfferCoach(
  page: CoachPage,
  local: CoachStorage | null | undefined,
  session?: CoachStorage | null,
): boolean {
  return !isCoachHidden(page, local) && !readPages(session, COACH_LATER_KEY).includes(page);
}

/** `나중에`: 이번 방문 동안 이 화면은 다시 묻지 않는다 */
export function postponeCoach(page: CoachPage, session: CoachStorage | null | undefined): void {
  const pages = readPages(session, COACH_LATER_KEY);
  if (!pages.includes(page)) writePages(session, [...pages, page], COACH_LATER_KEY);
}

/** `다시 보지 않기`: 이 화면은 더 묻지 않는다 */
export function hideCoach(page: CoachPage, local: CoachStorage | null | undefined): void {
  const pages = readPages(local);
  if (!pages.includes(page)) writePages(local, [...pages, page]);
}

/** `다시 보지 않기`를 풀어 다음 방문에 다시 묻게 한다. 숨겨 둔 적이 없으면 저장소를 건드리지 않는다 */
export function unhideCoach(page: CoachPage, local: CoachStorage | null | undefined): void {
  const pages = readPages(local);
  if (!pages.includes(page)) return;
  writePages(
    local,
    pages.filter((p) => p !== page),
  );
}

/** 모든 화면의 `다시 보지 않기`를 풀어 다음에 각 화면에 들어가면 다시 묻게 한다 */
export function resetCoach(local: CoachStorage | null | undefined): void {
  try {
    local?.removeItem(COACH_HIDDEN_KEY);
  } catch {
    // 저장소를 못 쓰면 지울 것도 없다
  }
}

/** 데모가 끝났다고 표시한다(sessionStorage). 곧바로 돌아간 화면에서 안내 창이 또 뜨지 않게 한다 */
export function markDemoEnded(session: CoachStorage | null | undefined, now: number = Date.now()): void {
  try {
    session?.setItem(COACH_AFTER_DEMO_KEY, String(now));
  } catch {
    // 표시를 못 남기면 안내 창이 한 번 더 뜰 수 있을 뿐이다
  }
}

/** 데모가 막 끝났으면 true 를 주고 표시를 지운다(한 번만). 오래된 표시는 무시한다 */
export function consumeDemoEnded(session: CoachStorage | null | undefined, now: number = Date.now()): boolean {
  try {
    const raw = session?.getItem(COACH_AFTER_DEMO_KEY);
    if (!raw) return false;
    session?.removeItem(COACH_AFTER_DEMO_KEY);
    const at = Number(raw);
    return Number.isFinite(at) && now - at >= 0 && now - at < AFTER_DEMO_MS;
  } catch {
    return false;
  }
}

/* ───────────── 말풍선 위치 ───────────── */

export type Rect = { top: number; left: number; width: number; height: number };
export type Size = { width: number; height: number };

/** 투어가 요소를 보이게 스크롤할 때 화면 위아래에 남기는 여백(px) */
export const COACH_SCROLL_EDGE = 72;

/**
 * 짚는 요소를 어떻게 보이게 스크롤할지 정한다. 위아래 여백 안에 다 보이면 스크롤하지 않는다(null).
 * 여백을 뺀 화면보다 긴 요소는 가운데에 두면 제목이 잘리므로 위쪽부터 보이게(start) 하고, 나머지는 가운데(center)에 둔다.
 * 다 보여도 가운데가 다른 요소(하단에 붙은 버튼 등)에 가려 있으면(covered) 눌러도 그 요소가 눌리므로 가운데로 옮긴다.
 * 투어 중에는 페이지 스크롤이 잠겨 사용자가 직접 옮겨 볼 수 없다.
 */
export function coachScrollBlock(
  box: { top: number; bottom: number; height: number },
  viewportHeight: number,
  { covered = false, edge = COACH_SCROLL_EDGE }: { covered?: boolean; edge?: number } = {},
): "start" | "center" | null {
  if (box.height > viewportHeight - edge * 2) return Math.abs(box.top - edge) < 1 ? null : "start";
  if (covered || box.top < edge || box.bottom > viewportHeight - edge) return "center";
  return null;
}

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
