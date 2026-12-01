import type { CoachPage } from "@/lib/coach-marks";

/** 헤더·사이드 메뉴의 `사용법` 버튼이 화면에 안내 창을 다시 열라고 알리는 이벤트 */
export const COACH_EVENT = "ax:coach";

export function openCoach(page: CoachPage): void {
  window.dispatchEvent(new CustomEvent(COACH_EVENT, { detail: { page } }));
}

export function isCoachEvent(event: Event, page: CoachPage): boolean {
  return event instanceof CustomEvent && (event.detail as { page?: unknown } | null)?.page === page;
}
