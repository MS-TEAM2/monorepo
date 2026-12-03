"use client";

import { usePathname, useRouter } from "next/navigation";
import { type MouseEvent, type PointerEvent, useCallback, useRef, useState } from "react";

import { useRequireLogin } from "@/components/auth/login-required";
import { getSessionStatus } from "@/lib/session";
import { isNavActive, shouldNavigateOnPress } from "@/lib/navigation";
import { menuHref, needsLoginPrompt } from "@/lib/return-to";

/**
 * 하단 탭을 누르는 순간 이동한다. 손가락을 뗄 때 오는 click 을 기다리지 않고 pointerdown 에서 바로 router.push 한다.
 * 새 화면이 그려지기 전에도 누른 탭이 먼저 강조되도록(pending) 표시를 앞당긴다. 주소가 바뀌면 pending 은 지운다.
 * 키보드(Enter)나 로그인 안내가 필요한 탭처럼 pointerdown 에서 처리하지 않은 경우는 click 에서 원래대로 처리한다.
 */
export function useInstantTab() {
  const router = useRouter();
  const pathname = usePathname() ?? "/";
  const { prompt } = useRequireLogin();
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [seenPath, setSeenPath] = useState(pathname);
  // 주소가 바뀌면(이동이 끝나면) 실제 주소로 강조한다. 렌더 중에 맞추는 React 권장 방식
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setPendingHref(null);
  }
  // pointerdown 에서 이미 옮긴 링크. 뒤따르는 click 이 같은 이동을 한 번 더 하지 않게 막는다
  const pressed = useRef<string | null>(null);

  const isActive = useCallback(
    (href: string, active: boolean) => (pendingHref ? pendingHref === href : active),
    [pendingHref],
  );

  const handlers = useCallback(
    (href: string) => ({
      onPointerDown: (event: PointerEvent<HTMLAnchorElement>) => {
        pressed.current = null;
        // 로그아웃 상태의 창업 진단 탭은 예시 결과 미리보기로 간다 (SCRUM-328). 강조는 누른 탭(href)에 둔다
        const target = menuHref(href, getSessionStatus());
        const go = shouldNavigateOnPress(event, {
          current: isNavActive(pathname, href),
          loginRequired: needsLoginPrompt(target, getSessionStatus()),
        });
        if (!go) return;
        pressed.current = href;
        setPendingHref(href);
        router.push(target);
      },
      onClick: (event: MouseEvent<HTMLAnchorElement>) => {
        if (pressed.current === href) {
          pressed.current = null;
          event.preventDefault();
          return;
        }
        // 키보드로 누르거나 미리보기에서 진단 탭을 다시 누른 경우. 로그인 창 대신 미리보기로 가거나 그대로 둔다
        const target = menuHref(href, getSessionStatus());
        if (target !== href) {
          event.preventDefault();
          if (!isNavActive(pathname, target)) router.push(target);
          return;
        }
        // 로그아웃 상태로 보호 화면을 누르면 이동 대신 로그인 필요 안내 창을 띄운다
        if (prompt(href)) event.preventDefault();
      },
    }),
    [pathname, prompt, router],
  );

  return { isActive, handlers };
}
