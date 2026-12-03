"use client";

import { useSyncExternalStore } from "react";

/** Tailwind `md`(768px) 이상. 상권 지도는 이 폭부터 왼쪽 사이드 패널로 보여 준다 */
const WIDE_QUERY = "(min-width: 768px)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(WIDE_QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/**
 * 화면이 넓은지(768px 이상). 정적 HTML(서버 렌더)에서는 false 로 그리고 브라우저에서 실제 값으로 바뀐다.
 * 모양만 다르면 `md:` 변형을 쓰고, 상태나 내용이 달라야 할 때만 이 훅을 쓴다.
 */
export function useWideScreen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => false,
  );
}

const NARROW_QUERY = "(max-width: 767.98px)";

function subscribeNarrow(onChange: () => void) {
  const media = window.matchMedia(NARROW_QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/** 좁은 화면(768px 미만)인지. 서버 렌더에서는 false */
export function useNarrowScreen(): boolean {
  return useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(NARROW_QUERY).matches,
    () => false,
  );
}
