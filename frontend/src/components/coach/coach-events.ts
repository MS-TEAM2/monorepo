import type { CoachPage } from "@/lib/coach-marks";

/** 헤더·사이드 메뉴의 `사용법` 버튼이 화면에 안내 창을 다시 열라고 알리는 이벤트 */
export const COACH_EVENT = "ax:coach";

export function openCoach(page: CoachPage): void {
  window.dispatchEvent(new CustomEvent(COACH_EVENT, { detail: { page } }));
}

function pageOf(event: Event): unknown {
  return event instanceof CustomEvent ? (event.detail as { page?: unknown } | null)?.page : undefined;
}

export function isCoachEvent(event: Event, page: CoachPage): boolean {
  return pageOf(event) === page;
}

/** 안내 창에서 `둘러보기`를 누르면 알리는 이벤트. 레이아웃의 CoachDemo 가 받아 그 화면의 데모를 시작한다 */
export const COACH_DEMO_EVENT = "ax:coach-demo";

export function startCoachDemo(page: CoachPage): void {
  window.dispatchEvent(new CustomEvent(COACH_DEMO_EVENT, { detail: { page } }));
}

/** 시작 이벤트가 알려 준 화면. 모르는 값이면 null */
export function demoEventPage(event: Event): CoachPage | null {
  const page = pageOf(event);
  return page === "explore" || page === "diagnose" || page === "contract" || page === "guide" ? page : null;
}
