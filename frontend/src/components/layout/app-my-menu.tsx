"use client";

import { LogOut, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { cloneElement, type MouseEvent, type ReactElement } from "react";

import { useRequireLogin } from "@/components/auth/login-required";
import { useLogout } from "@/components/layout/header-account";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MY_REPORT_PATHS } from "@/lib/my-report-view";
import { useSessionStatus } from "@/lib/use-session";

type TriggerProps = {
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  disabled?: boolean;
  "aria-label"?: string;
};

/**
 * 앱(웹뷰)의 `MY`·`마이페이지` 메뉴 (SCRUM-238). 웹 헤더 계정 메뉴(HeaderAccount)와 같은 기능이다.
 * - 로그아웃 상태: 누르면 로그인 창을 연다.
 * - 로그인 상태: 누르면 `마이페이지`(S09)·`로그아웃`(A29) 메뉴를 연다 (SCRUM-248 이름).
 * 누르는 버튼(trigger)은 하단 탭·사이드바가 각자 모양대로 넘긴다.
 */
export function AppMyMenu({
  trigger,
  side = "top",
  align = "end",
  onBeforeAction,
}: {
  trigger: ReactElement<TriggerProps>;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  /** 메뉴 항목·로그인을 누르기 직전에 부른다 (사이드바를 닫는 데 쓴다) */
  onBeforeAction?: () => void;
}) {
  const router = useRouter();
  const session = useSessionStatus();
  const { openLogin } = useRequireLogin();
  const { busy, logout } = useLogout();

  if (session !== "logged_in") {
    return cloneElement(trigger, {
      onClick: () => {
        onBeforeAction?.();
        openLogin();
      },
    });
  }

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>{cloneElement(trigger, { disabled: busy })}</DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align}>
        <DropdownMenuItem
          className="min-h-11"
          onSelect={() => {
            onBeforeAction?.();
            router.push(MY_REPORT_PATHS.home);
          }}
        >
          <UserRound aria-hidden="true" />
          마이페이지
        </DropdownMenuItem>
        <DropdownMenuItem
          className="min-h-11"
          onSelect={() => {
            onBeforeAction?.();
            void logout();
          }}
        >
          <LogOut aria-hidden="true" />
          {busy ? "로그아웃하는 중…" : "로그아웃"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
