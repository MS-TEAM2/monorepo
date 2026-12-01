"use client";

import { useSyncExternalStore } from "react";

import { APP_MODE_ATTRIBUTE } from "@/lib/app-mode";

/**
 * `<html data-app>` 이 붙거나 떨어지면 다시 그린다.
 * 안드로이드 웹뷰는 앱 정보를 페이지 스크립트보다 늦게 넣는 경우가 있어, 처음 화면을 그린 뒤에 AppModeSync 가 붙이기도 한다.
 * 그때 다시 읽지 않으면 모양(app: 변형)은 앱인데 동작은 웹으로 남는다 (SCRUM-238)
 */
function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: [APP_MODE_ATTRIBUTE] });
  return () => observer.disconnect();
}

/**
 * 앱 모양으로 그리는 중인지(`<html data-app>`). 앱(웹뷰)과 개발 서버의 `?app` 미리보기에서 true.
 * 정적 HTML(서버 렌더)에서는 false 로 그리고, 브라우저에서 실제 값으로 바뀐다 (hydration 불일치 없음).
 * 스타일만 다르면 `app:` 변형을 쓰고, 상태나 내용이 달라야 할 때만 이 훅을 쓴다.
 */
export function useAppMode(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => document.documentElement.hasAttribute(APP_MODE_ATTRIBUTE),
    () => false,
  );
}
