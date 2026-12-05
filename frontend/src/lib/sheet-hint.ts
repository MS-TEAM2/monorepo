/**
 * 지도 홈 하단 창의 '끌어 올리기' 힌트 (SCRUM-382).
 * 접힌 창이 살짝 올라왔다 착지하며 위쪽 테두리에 주황 빛이 돈다. 처음 쓰는 사용자에게 창을 펼칠 수 있다고 알려 준다.
 * 한 번이라도 펼치거나 요약 칸을 누르면 이 기기(localStorage)에 남겨 다시 보여 주지 않는다
 */

export const SHEET_HINT_KEY = "jcs.explore.sheet-hint.v1";

/** 지도 홈에 들어온 뒤 힌트를 재생하는 때(ms). 3초 간격으로 두 번 */
export const SHEET_HINT_TIMES_MS = [3000, 6000] as const;

export type HintStorage = Pick<Storage, "getItem" | "setItem">;

/** 이미 창을 펼쳐 봤는지. 저장소를 못 읽으면(사생활 보호 모드 등) 아직 안 본 것으로 둔다 */
export function hintSeen(storage: HintStorage | null | undefined): boolean {
  try {
    return storage?.getItem(SHEET_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

/** 창을 펼쳐 봤다고 남긴다. 저장소를 못 쓰면 다음 방문에 한 번 더 보일 뿐이다 */
export function markHintSeen(storage: HintStorage | null | undefined): void {
  try {
    storage?.setItem(SHEET_HINT_KEY, "1");
  } catch {
    // 무시한다
  }
}

/**
 * 힌트를 재생할지. 하단 창이 접혀 있고, 분석 전이고, 아직 펼쳐 본 적이 없을 때만 재생한다.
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
