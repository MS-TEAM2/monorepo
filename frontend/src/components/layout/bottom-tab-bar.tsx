"use client";

import { UserRound } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { useRequireLogin } from "@/components/auth/login-required";
import { NavIcon } from "@/components/layout/nav-icon";
import { MY_REPORT_PATHS } from "@/lib/my-report-view";
import { isNavActive, NAV_ITEMS, type NavItem, tabTransitionTypes, WEB_TAB_ITEMS } from "@/lib/navigation";
import { cn } from "@/lib/utils";

/** 탭 한 칸의 모양 */
const TAB =
  "relative flex h-14 w-full flex-col items-center justify-center gap-0.5 text-xs transition-[color,transform] active:scale-95";
const TAB_IDLE = "font-medium text-muted-foreground";
const TAB_ACTIVE = "font-bold text-primary";

/**
 * 모바일 하단 탭바 (768px 미만). 엄지가 닿는 아래쪽에 주요 이동을 둔다.
 * 웹 탭은 지도·진단·계약서·체크·MY 다섯 칸이다. 375px에서 한 칸 75px, 높이 56px(h-14)라 터치 영역 44×44px 이상이다.
 * 현재 탭은 색뿐 아니라 굵기와 위쪽 막대로도 구분한다.
 * 앱(웹뷰)에서는 본문이 가려지지 않도록 PageShell 이 탭바만큼 아래 여백을 둔다.
 *
 * 앱(웹뷰)에서는 가장자리 여백을 두고 지도 위에 떠 있는 둥근 바로 둔다 (SCRUM-238). 지도는 탭바 아래까지 깔린다.
 * 앱 탭은 웹과 따로 지도·진단·계약서·체크·MY 다섯 개다(AppTabs). 지원정책은 오른쪽 위 ≡ 사이드바(AppSidebar)에 둔다.
 * 지도 화면의 하단 분석창은 이 탭바 뒤에 겹쳐 깔린다.
 * 앱인지는 `<html data-app>`(app: 변형)로 가려 첫 화면부터 앱 모양으로 그린다.
 */
export function BottomTabBar({ items = WEB_TAB_ITEMS }: { items?: readonly NavItem[] }) {
  const pathname = usePathname() ?? "/";
  const { prompt } = useRequireLogin();

  return (
    <nav
      aria-label="하단 메뉴"
      data-tab-bar
      // 화면이 바뀌는 동안 탭바는 움직이지 않고 내용 위에 그대로 둔다 (globals.css 화면 전환)
      style={{ viewTransitionName: "tab-bar" }}
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 pb-[var(--safe-bottom)] md:hidden",
        // 앱: 태블릿 폭에서도 헤더가 없으므로 숨기지 않고, 가장자리에서 띄운 둥근 바로 그린다
        "app:block app:inset-x-edge app:bottom-[var(--tabbar-bottom)] app:overflow-hidden app:rounded-full app:border app:border-border app:bg-white app:pb-0 app:shadow-[0_0_0_1px_rgb(41_31_27/0.04),0_-2px_12px_rgb(41_31_27/0.06),0_2px_6px_rgb(41_31_27/0.09),0_10px_28px_rgb(41_31_27/0.16)] app:backdrop-blur-none",
        // 앱: 지도 위에 뜬 탭바를 자기 층에 따로 둔다 (지도가 움직일 때 아래 분석창과 함께 다시 그려지며 깜빡이지 않게)
        "app:will-change-transform",
      )}
    >
      <ul className="grid auto-cols-fr grid-flow-col app:hidden">
        {items.map((item) => {
          const active = isNavActive(pathname, item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                transitionTypes={tabTransitionTypes(pathname, item.href)}
                aria-current={active ? "page" : undefined}
                // 로그아웃 상태로 보호 화면을 누르면 이동 대신 로그인 필요 안내 창을 띄운다
                onClick={(event) => {
                  if (prompt(item.href)) event.preventDefault();
                }}
                className={cn(TAB, active ? TAB_ACTIVE : TAB_IDLE)}
              >
                {active && (
                  // 탭을 옮기면 막대가 다음 탭으로 미끄러진다
                  <motion.span
                    layoutId="web-tab-indicator"
                    transition={{ type: "spring", stiffness: 500, damping: 38 }}
                    aria-hidden="true"
                    className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-primary app:inset-x-6 app:top-1"
                  />
                )}
                <NavIcon name={item.icon} className="size-5" />
                {item.shortLabel}
              </Link>
            </li>
          );
        })}
        <li>
          <Link
            href={MY_REPORT_PATHS.home}
            transitionTypes={tabTransitionTypes(pathname, MY_REPORT_PATHS.home)}
            aria-current={isNavActive(pathname, MY_REPORT_PATHS.home) ? "page" : undefined}
            aria-label="MY: 마이페이지"
            onClick={(event) => {
              if (prompt(MY_REPORT_PATHS.home)) event.preventDefault();
            }}
            className={cn(TAB, isNavActive(pathname, MY_REPORT_PATHS.home) ? TAB_ACTIVE : TAB_IDLE)}
          >
            {isNavActive(pathname, MY_REPORT_PATHS.home) && (
              <motion.span
                layoutId="web-tab-indicator"
                transition={{ type: "spring", stiffness: 500, damping: 38 }}
                aria-hidden="true"
                className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-primary"
              />
            )}
            <UserRound className="size-5" aria-hidden="true" />
            MY
          </Link>
        </li>
      </ul>
      <AppTabs pathname={pathname} />
    </nav>
  );
}

/** 앱 탭 한 칸의 안쪽(선택 막대·아이콘·이름) */
function TabFace({ active, icon, label }: { active: boolean; icon: ReactNode; label: string }) {
  return (
    <>
      {active && (
        <motion.span
          layoutId="app-tab-indicator"
          transition={{ type: "spring", stiffness: 500, damping: 38 }}
          aria-hidden="true"
          className="absolute inset-x-6 top-1 h-0.5 rounded-full bg-primary"
        />
      )}
      {icon}
      {label}
    </>
  );
}

const APP_TAB_ITEMS = {
  map: NAV_ITEMS.find((item) => item.href === "/explore")!,
  diagnose: NAV_ITEMS.find((item) => item.href === "/diagnose")!,
  contract: NAV_ITEMS.find((item) => item.href === "/contract")!,
  guide: NAV_ITEMS.find((item) => item.href === "/guide")!,
};

/**
 * 앱(웹뷰) 하단 탭: 지도·창업진단·계약서·체크·MY. 웹에서는 그리지 않는다.
 * - 체크: 체크리스트(/guide). 계약서 오른쪽, MY 왼쪽에 둔다.
 * - 지도: `/`(첫 화면)도 지도라서 함께 강조한다. 홈 탭은 뺐다(지도 탭과 겹친다).
 * - MY: 메뉴 없이 바로 마이페이지로 간다. 로그아웃 상태면 로그인 창을 띄운다(useRequireLogin). 로그아웃은 마이페이지에 있다.
 */
function AppTabs({ pathname }: { pathname: string }) {
  const { prompt } = useRequireLogin();

  function linkTab(href: string, label: string, icon: ReactNode, active: boolean, ariaLabel?: string) {
    return (
      <li key={href}>
        <Link
          href={href}
          transitionTypes={tabTransitionTypes(pathname, href)}
          aria-current={active ? "page" : undefined}
          aria-label={ariaLabel}
          onClick={(event) => {
            if (prompt(href)) event.preventDefault();
          }}
          className={cn(TAB, active ? TAB_ACTIVE : TAB_IDLE)}
        >
          <TabFace active={active} icon={icon} label={label} />
        </Link>
      </li>
    );
  }

  function navTab(item: NavItem, active = isNavActive(pathname, item.href), label = item.shortLabel) {
    return linkTab(item.href, label, <NavIcon name={item.icon} className="size-5" />, active);
  }

  return (
    <ul className="hidden auto-cols-fr grid-flow-col app:grid">
      {navTab(APP_TAB_ITEMS.map, pathname === "/" || isNavActive(pathname, APP_TAB_ITEMS.map.href))}
      {/* 앱 탭은 5칸이어도 한 칸이 약 70px 라 `창업진단`(약 48px)이 한 줄에 들어간다 (웹 하단 탭은 `진단`) */}
      {navTab(APP_TAB_ITEMS.diagnose, undefined, "창업진단")}
      {navTab(APP_TAB_ITEMS.contract)}
      {navTab(APP_TAB_ITEMS.guide)}
      {linkTab(
        MY_REPORT_PATHS.home,
        "MY",
        <UserRound className="size-5" aria-hidden="true" />,
        isNavActive(pathname, MY_REPORT_PATHS.home),
        "MY: 마이페이지",
      )}
    </ul>
  );
}
