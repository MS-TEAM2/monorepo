"use client";

import { useEffect } from "react";

import { useAppInfo } from "@/hooks/use-app-info";
import { APP_MODE_ATTRIBUTE, APP_PREVIEW_KEY } from "@/lib/app-mode";

/**
 * 앱(웹뷰)이면 `<html data-app>` 을 유지한다 (SCRUM-238).
 * 개발 서버의 `?app` 미리보기도 같은 방식으로 유지한다.
 * 첫 화면은 layout 의 appModeScript 가 붙이지만, React 가 화면을 이어받으며 `<html>` 을 다시 그리면 지워질 수 있어 다시 붙인다.
 */
export function AppModeSync() {
  const inApp = useAppInfo() !== null;
  useEffect(() => {
    const preview = process.env.NODE_ENV === "development" && sessionStorage.getItem(APP_PREVIEW_KEY) !== null;
    if (inApp || preview) document.documentElement.setAttribute(APP_MODE_ATTRIBUTE, "");
  }, [inApp]);
  return null;
}
