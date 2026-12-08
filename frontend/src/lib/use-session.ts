"use client";

import { useSyncExternalStore } from "react";

import { getSessionStatus, getSessionVersion, subscribeSession, type SessionStatus } from "@/lib/session";

/** 화면에서 로그인 상태를 읽는다. 정적 내보내기 HTML 에서는 로그아웃 상태로 그린 뒤 브라우저에서 맞춘다 */
export function useSessionStatus(): SessionStatus {
  return useSyncExternalStore(
    subscribeSession,
    () => getSessionStatus(),
    () => "logged_out",
  );
}

/** 로그인 상태가 계속 logged_in 이어도 A→B 토큰 교체를 화면이 구분한다. 토큰 자체는 React 상태에 두지 않는다. */
export function useSessionVersion(): number {
  return useSyncExternalStore(subscribeSession, getSessionVersion, () => 0);
}
