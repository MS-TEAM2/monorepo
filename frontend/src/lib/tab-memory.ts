/**
 * 글로벌 네비게이션(하단 탭·앱 사이드바·헤더 메뉴)의 탭별 마지막 화면 기억 (SCRUM-379).
 * 다른 탭에 다녀와도 그 탭에서 보던 하위 화면(예: 계약서 조건 확인)으로 돌아온다. 이 기기의 메모리에만 두고
 * 저장소에 쓰거나 서버로 보내지 않는다. 로그아웃하면 모두 비운다.
 * 이미 그 탭에 있을 때 같은 탭을 누르면 탭의 첫 화면으로 간다.
 */
import { isNavActive, NAV_ITEMS } from "@/lib/navigation";
import { MY_REPORT_PATHS } from "@/lib/my-report-view";

/** 글로벌 네비게이션의 탭 첫 화면들. 메뉴 항목 전체와 MY */
export const TAB_ROOTS: readonly string[] = [...NAV_ITEMS.map((item) => item.href), MY_REPORT_PATHS.home];

/** 기억하지 않는 화면. 로그인·콜백은 다녀와도 의미가 없다 */
const NOT_REMEMBERED = /^\/(login|auth)(\/|$)/;

const lastPath = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  version += 1;
  for (const listener of listeners) listener();
}

/** 기억이 바뀌면 알린다(메뉴 링크 주소를 새로 그리려고 useSyncExternalStore 가 쓴다) */
export function subscribeTabMemory(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 기억이 바뀔 때마다 올라가는 번호 */
export function tabMemoryVersion(): number {
  return version;
}

/** 이 경로가 속한 탭의 첫 화면. 탭에 속하지 않으면 null */
export function tabRootOf(pathname: string): string | null {
  if (NOT_REMEMBERED.test(pathname)) return null;
  return TAB_ROOTS.find((root) => isNavActive(pathname, root)) ?? null;
}

/** 지금 보는 화면을 그 탭의 마지막 화면으로 기억한다. 탭에 속하지 않는 화면은 무시한다 */
export function rememberPath(pathname: string, search: string): void {
  const root = tabRootOf(pathname);
  if (root === null) return;
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const next = `${path}${search}`;
  if (lastPath.get(root) === next) return;
  lastPath.set(root, next);
  changed();
}

/**
 * 탭 메뉴를 눌렀을 때 갈 주소. 이미 그 탭에 있으면 첫 화면, 다른 탭에서 오면 기억한 마지막 화면이다.
 * 기억한 화면이 없으면 첫 화면이다.
 */
export function resolveTabHref(root: string, currentPathname: string): string {
  if (isNavActive(currentPathname, root)) return root;
  return lastPath.get(root) ?? root;
}

/** 한 탭의 기억을 지운다. 보던 계약·진단이 만료·삭제돼 그 주소가 더는 열리지 않을 때 쓴다 */
export function forgetTabPath(root: string): void {
  if (lastPath.delete(root)) changed();
}

/** 모든 탭의 기억을 지운다. 로그아웃·계정 변경 때 쓴다 */
export function forgetAllTabPaths(): void {
  if (lastPath.size === 0) return;
  lastPath.clear();
  changed();
}
