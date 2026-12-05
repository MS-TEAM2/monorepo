"use client";

import { useEffect } from "react";

import { useAppInfo } from "@/hooks/use-app-info";
import { hasAskedForPush, isPushOptedOut, markAskedForPush, registerPush, supportsPush } from "@/lib/push";
import { useSessionStatus } from "@/lib/use-session";

/**
 * iPhone 앱의 푸시 알림 준비 (F18·F19, SCRUM-380).
 * - 앱을 처음 열 때 한 번 알림 허용을 묻는다(로그인 여부와 상관없이). 이후에는 마이페이지 > 설정에서 바꾼다.
 * - 로그인한 상태이고 알림을 이미 허용했다면, 앱을 열 때마다 푸시 토큰을 서버에 다시 등록한다.
 *   토큰이 바뀌거나 다른 계정으로 로그인했을 때를 위해서다. 이때는 권한 창을 띄우지 않는다(prompt: false).
 */
export function PushSync() {
  const info = useAppInfo();
  const session = useSessionStatus();
  const supported = supportsPush(info);
  const loggedIn = session === "logged_in";

  useEffect(() => {
    if (!supported || hasAskedForPush()) return;
    markAskedForPush();
    void registerPush({ prompt: true });
  }, [supported]);

  useEffect(() => {
    // 설정에서 직접 끈 기기는 다시 켤 때까지 등록하지 않는다
    if (supported && loggedIn && !isPushOptedOut()) void registerPush({ prompt: false });
  }, [supported, loggedIn]);

  return null;
}
