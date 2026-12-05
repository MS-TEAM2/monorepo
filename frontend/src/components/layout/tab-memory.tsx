"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";

import { forgetAllTabPaths, rememberPath } from "@/lib/tab-memory";
import { markPopped, recordNavigation, resetNavHistory } from "@/lib/nav-history";
import { endGlobalNavigation, forgetAllTabState, isGlobalNavigation } from "@/lib/tab-state";
import { getSessionStatus, subscribeSession } from "@/lib/session";

/**
 * 탭별 마지막 화면을 기억하고(lib/tab-memory), 글로벌 네비게이션 이동이 끝나면 보존 표시를 끈다 (SCRUM-379).
 * 로그아웃하면 기억한 화면과 보존한 작업 상태를 모두 비운다.
 */
/** 새 화면이 그려진 뒤 글로벌 네비게이션 표시를 유지하는 시간 */
const SETTLE_MS = 800;

function Remember() {
  const pathname = usePathname() ?? "/";
  const search = useSearchParams().toString();
  const query = search ? `?${search}` : "";

  useEffect(() => {
    rememberPath(pathname, query);
    // 이동 기록. 이 시점에는 글로벌 네비게이션 표시가 아직 켜져 있다
    recordNavigation(pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname, isGlobalNavigation());
    // 새 화면이 자리 잡은 뒤에는 보존하지 않는다. 데이터를 받은 뒤에 그려지는 칸도 상태를 복원할 수 있게 잠시 둔다
    const timer = setTimeout(endGlobalNavigation, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [pathname, query]);

  return null;
}

function ForgetOnLogout() {
  useEffect(() => {
    const forgetIfLoggedOut = () => {
      if (getSessionStatus() !== "logged_out") return;
      forgetAllTabPaths();
      forgetAllTabState();
      resetNavHistory();
    };
    return subscribeSession(forgetIfLoggedOut);
  }, []);

  // 브라우저 뒤로·앞으로 가기를 알려 이동 기록을 되감는다 (SCRUM-384)
  useEffect(() => {
    window.addEventListener("popstate", markPopped);
    return () => window.removeEventListener("popstate", markPopped);
  }, []);
  return null;
}

export function TabMemory() {
  return (
    <>
      {/* useSearchParams 는 정적 내보내기에서 Suspense 안에 둔다 */}
      <Suspense fallback={null}>
        <Remember />
      </Suspense>
      <ForgetOnLogout />
    </>
  );
}
