/**
 * 화면 이동 기록 추적 (SCRUM-384).
 * 브라우저 기록은 글로벌 네비게이션(하단 탭 등)으로 옮긴 화면도 쌓아서, `router.back()` 만 쓰면 뒤로 가기 버튼이
 * 직전에 보던 다른 탭으로 간다. 각 화면이 글로벌 네비게이션으로 도착했는지 함께 기억해 뒤로 갈 곳을 정한다.
 * 이 기기의 메모리에만 두고 저장하지 않는다.
 */

export type NavEntry = { path: string; viaGlobal: boolean };

export type BackAction = "back" | "fallback";

/** 안 쌓이게 상한을 둔다 */
const MAX_ENTRIES = 50;

let stack: NavEntry[] = [];
let popped = false;

/** 브라우저의 뒤로·앞으로 가기(popstate)가 있었다. 다음 경로 기록을 이동 대신 되감기로 처리한다 */
export function markPopped(): void {
  popped = true;
}

/** 화면이 바뀌었다. 같은 경로가 이어지면(쿼리만 바뀐 경우 등) 새 기록으로 치지 않는다 */
export function recordNavigation(path: string, viaGlobal: boolean): void {
  const wasPopped = popped;
  popped = false;
  const top = stack[stack.length - 1];
  if (top?.path === path) return;
  if (wasPopped) {
    const index = stack.map((entry) => entry.path).lastIndexOf(path);
    // 기록에 없는 화면으로 되돌아왔으면(앞으로 가기 등) 알 수 없으므로 새로 시작한다
    stack = index >= 0 ? stack.slice(0, index + 1) : [{ path, viaGlobal: false }];
    return;
  }
  stack = [...stack, { path, viaGlobal }].slice(-MAX_ENTRIES);
}

/**
 * 뒤로 가기 버튼이 할 일. 화면 안 링크로 들어온 화면이고 바로 전 화면이 있으면 그리로(`back`),
 * 글로벌 네비게이션으로 도착했거나 기록이 없으면(주소로 직접 연 경우) 상위 화면(`fallback`)이다.
 */
export function resolveBack(): BackAction {
  const top = stack[stack.length - 1];
  if (!top || top.viaGlobal || stack.length < 2) return "fallback";
  return "back";
}

/** 기록을 비운다. 로그아웃·테스트 때 쓴다 */
export function resetNavHistory(): void {
  stack = [];
  popped = false;
}
