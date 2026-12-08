"use client";

import { LogIn, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { useRequireLogin } from "@/components/auth/login-required";
import { notify } from "@/components/feedback/toast";
import { useOptionalStartup } from "@/components/screens/startup-provider";
import { logout } from "@/lib/api/users";
import { MY_REPORT_PATHS } from "@/lib/my-report-view";
import { isNavActive } from "@/lib/navigation";
import { isProtectedPath, markLogoutRedirect, showsHeaderAccount } from "@/lib/return-to";
import { getSessionToken } from "@/lib/session";
import { useSessionStatus } from "@/lib/use-session";
import { cn } from "@/lib/utils";

/** 참고 시안처럼 테두리만 있는 네모 버튼 */
const PILL =
  "inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-input bg-card px-4 text-[15px] font-bold whitespace-nowrap text-foreground transition-colors hover:border-brand-light hover:text-primary";

/** 로그인 상태의 계정 메뉴 버튼. 글자 없이 사람 아이콘만 둔다 (SCRUM-248) */
const ICON_BUTTON =
  "inline-flex size-11 items-center justify-center rounded-lg border border-input bg-card text-foreground transition-colors hover:border-brand-light hover:text-primary disabled:opacity-60";

/** 로그인 후 보던 화면으로 돌아오도록 주소를 기억하고 로그인 화면으로 간다 (specs/social-login R4) */
export function HeaderLoginButton() {
  const { openLogin } = useRequireLogin();
  return (
    <button type="button" onClick={() => openLogin()} className={PILL}>
      <LogIn className="w-4 h-4" aria-hidden="true" />
      로그인
    </button>
  );
}

/** 로그아웃(A29). 헤더 계정 메뉴와 앱 하단 탭의 내 계정 메뉴가 함께 쓴다 */
export function useLogout() {
  const startup = useOptionalStartup();
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    // 보호 화면에 있으면 AuthGuard 가 로그인 화면 대신 상권 지도로 보낸다
    if (isProtectedPath(window.location.pathname)) markLogoutRedirect();
    // 서버 확인이 안 돼도 이 기기의 로그인은 끝난다 (A29, S11 과 같은 처리)
    await logout();
    if (getSessionToken() !== null) {
      setBusy(false);
      return;
    }
    startup?.resetAll();
    setBusy(false);
    notify.success("로그아웃했어요");
  }

  return { busy, logout: run };
}

/**
 * 헤더 우상단 로그인·마이페이지 버튼 (SCRUM-193, Notion 기획서 S01·S09).
 * 로그아웃 상태: `로그인`. 로그인 상태: 사람 아이콘 버튼을 누르면 바로 마이페이지(S09)로 간다.
 * 로그아웃은 마이페이지 아래 계정 메뉴에서 한다. 로그인·콜백 화면에서는 숨긴다.
 */
export function HeaderAccount() {
  const pathname = usePathname() ?? "/";
  const session = useSessionStatus();

  if (!showsHeaderAccount(pathname)) return null;
  if (session !== "logged_in") return <HeaderLoginButton />;

  const current = isNavActive(pathname, MY_REPORT_PATHS.home);
  return (
    <Link
      href={MY_REPORT_PATHS.home}
      aria-label="마이페이지"
      aria-current={current ? "page" : undefined}
      className={cn(ICON_BUTTON, current && "border-brand-light bg-primary-soft text-primary")}
    >
      <UserRound className="size-5" aria-hidden="true" />
    </Link>
  );
}
