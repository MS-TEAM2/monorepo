"use client";

import { useEffect } from "react";

import { useAppInfo } from "@/hooks/use-app-info";
import {
  APP_MODE_ATTRIBUTE,
  APP_PLATFORM_ATTRIBUTE,
  APP_PREVIEW_KEY,
  appPlatformValue,
  MOBILE_APP_UI_QUERY,
} from "@/lib/app-mode";

/**
 * 앱(웹뷰)이거나 휴대폰 폭이면 `<html data-app>` 을 유지한다 (SCRUM-238). 개발 서버의 `?app` 미리보기도 같다.
 * 첫 화면은 layout 의 appModeScript 가 붙이지만, React 가 화면을 이어받으며 `<html>` 을 다시 그리면 지워질 수 있어 다시 붙인다.
 * 웹 브라우저 폭이 768px 을 넘나들면 앱 모양과 웹 모양을 바꾼다.
 */
export function AppModeSync() {
  const info = useAppInfo();
  const inApp = info !== null;
  const platform = appPlatformValue(info);
  useEffect(() => {
    const root = document.documentElement;
    const preview = process.env.NODE_ENV === "development" && sessionStorage.getItem(APP_PREVIEW_KEY) !== null;
    if (platform) root.setAttribute(APP_PLATFORM_ATTRIBUTE, platform);
    const narrow = window.matchMedia(MOBILE_APP_UI_QUERY);
    const apply = () => {
      if (inApp || preview || narrow.matches) root.setAttribute(APP_MODE_ATTRIBUTE, "");
      else root.removeAttribute(APP_MODE_ATTRIBUTE);
    };
    apply();
    narrow.addEventListener("change", apply);
    return () => narrow.removeEventListener("change", apply);
  }, [inApp, platform]);
  return null;
}
