"use client";

import { useEffect } from "react";

import { useAppInfo } from "@/hooks/use-app-info";
import { registerPush, supportsPush } from "@/lib/push";
import { useSessionStatus } from "@/lib/use-session";

/**
 * iPhone 앱에서 로그인한 상태이고 알림을 이미 허용했다면, 앱을 열 때마다 푸시 토큰을 서버에 다시 등록한다.
 * 토큰이 바뀌거나 다른 계정으로 로그인했을 때를 위해서다. 권한 창은 띄우지 않는다(prompt: false).
 */
export function PushSync() {
  const info = useAppInfo();
  const session = useSessionStatus();
  const enabled = supportsPush(info) && session === "logged_in";

  useEffect(() => {
    if (enabled) void registerPush({ prompt: false });
  }, [enabled]);

  return null;
}
