"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef } from "react";

import { SCREEN_PATHS } from "@/components/screens/use-go-screen";
import { MY_REPORT_PATHS } from "@/lib/my-report-view";

/** 화면을 옮긴 뒤 닫히는 창을 숨겨 두는 시간(ms). 창이 닫히는 애니메이션(0.2초)보다 길다 */
const NAVIGATING_MS = 400;

/** 버튼(router.push)으로 가는 주요 화면. 링크(<Link>)는 화면에 보이면 Next 가 알아서 미리 받는다 */
const WARM_PATHS = [...Object.values(SCREEN_PATHS), MY_REPORT_PATHS.home];

/**
 * 버튼을 눌렀을 때 바로 반응하게 하는 준비. 화면에는 아무것도 그리지 않는다.
 * - iOS(사파리·웹뷰)는 문서에 touchstart 처리기가 하나도 없으면 :active(누름 효과)를 늦게 붙이거나 건너뛴다. 빈 처리기를 단다.
 * - 버튼으로 옮겨 가는 화면은 처음 누를 때 화면 파일을 받느라 멈칫한다. 첫 화면이 다 그려진 뒤 한가할 때 미리 받아 둔다.
 * - 화면을 옮길 때 닫히는 중인 메뉴·창이 새 화면에 겹쳐 보이지 않게 한다.
 */
export function InteractionWarmup() {
  const router = useRouter();
  const pathname = usePathname();
  const firstPath = useRef(pathname);

  // 화면 주소가 바뀐 직후 잠깐 html[data-navigating] 을 붙인다. 닫히는 중인 메뉴·창이 새 화면 위에 겹쳐 보이지 않게
  // globals.css 가 이 동안 닫히는 창을 바로 숨긴다. 그리기 전에 붙이도록 layout effect 를 쓴다
  useLayoutEffect(() => {
    if (pathname === firstPath.current) return;
    firstPath.current = pathname;
    const root = document.documentElement;
    root.setAttribute("data-navigating", "");
    const timer = window.setTimeout(() => root.removeAttribute("data-navigating"), NAVIGATING_MS);
    return () => {
      window.clearTimeout(timer);
      root.removeAttribute("data-navigating");
    };
  }, [pathname]);

  useEffect(() => {
    const noop = () => {};
    document.addEventListener("touchstart", noop, { passive: true });
    return () => document.removeEventListener("touchstart", noop);
  }, []);

  useEffect(() => {
    const warm = () => {
      for (const path of WARM_PATHS) router.prefetch(path);
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warm, { timeout: 3000 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(warm, 1500);
    return () => window.clearTimeout(timer);
  }, [router]);

  return null;
}
