/**
 * 지도 홈 하단 창의 '끌어 올리기' 힌트 (SCRUM-382).
 * 접힌 창이 살짝 올라왔다 착지하며 위쪽 테두리에 주황 빛이 돈다. 창을 펼칠 수 있다고 알려 준다.
 * 새로고침하거나 초기화해 조건 패널이 새로 그려질 때마다 다시 재생하고, 그 패널에서 펼쳐 보면 더 재생하지 않는다
 */

/**
 * 힌트를 재생하는 때(ms). 로딩·동의 창이 내려가 지도만 남은 시점(SCRUM-407)부터 1초 뒤에 한 번, 그 1.5초 뒤에 한 번 더 재생한다
 */
export const SHEET_HINT_TIMES_MS = [1000, 2500] as const;

/**
 * 힌트를 재생할지. 하단 창이 접혀 있고, 분석 전이고, 이 패널에서 아직 펼쳐 본 적이 없을 때만 재생한다.
 * 둘러보기 중에는 안내 창과 겹치지 않게 재생하지 않는다
 */
export function shouldPlaySheetHint(input: {
  sheet: boolean;
  collapsed: boolean;
  hasResults: boolean;
  seen: boolean;
  demo: boolean;
}): boolean {
  return input.sheet && input.collapsed && !input.hasResults && !input.seen && !input.demo;
}
