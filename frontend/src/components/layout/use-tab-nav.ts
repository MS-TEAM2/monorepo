"use client";

import { usePathname } from "next/navigation";
import { useCallback, useSyncExternalStore } from "react";

import { resolveTabHref, subscribeTabMemory, tabMemoryVersion, tabRootOf } from "@/lib/tab-memory";
import { beginGlobalNavigation } from "@/lib/tab-state";

/**
 * 글로벌 네비게이션(하단 탭·앱 사이드바·헤더 메뉴) 링크가 쓰는 규칙 (SCRUM-379).
 * - `hrefFor(root)`: 다른 탭에서 오면 그 탭의 마지막 화면, 이미 그 탭이면 첫 화면. 링크의 href 로 쓴다.
 * - `markNavigation(root)`: 글로벌 네비게이션으로 이동한다고 표시한다. 이 이동에서 사라지는 화면만 작업 상태를 남긴다.
 *   같은 화면으로 가는 누름은 이동이 없으므로 표시하지 않는다.
 */
export function useTabNav() {
  const pathname = usePathname() ?? "/";
  // 기억이 바뀌면 링크를 새로 그린다. 값은 쓰지 않고 구독만 한다
  useSyncExternalStore(subscribeTabMemory, tabMemoryVersion, () => 0);

  const hrefFor = useCallback((root: string) => resolveTabHref(root, pathname), [pathname]);

  const markNavigation = useCallback(
    (root: string) => {
      // 지금 보는 화면으로 가는 누름은 이동이 없다
      const target = resolveTabHref(root, pathname).split("?")[0] ?? root;
      if (target === pathname.replace(/\/+$/, "") || (pathname === "/" && target === "/")) return;
      beginGlobalNavigation(tabRootOf(pathname), window.scrollY);
    },
    [pathname],
  );

  return { hrefFor, markNavigation };
}
