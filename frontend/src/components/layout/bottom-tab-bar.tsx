"use client";

import { House, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { useRequireLogin } from "@/components/auth/login-required";
import { AppMyMenu } from "@/components/layout/app-my-menu";
import { NavIcon } from "@/components/layout/nav-icon";
import { MAP_HOME_EVENT } from "@/lib/app-mode";
import { MY_REPORT_PATHS } from "@/lib/my-report-view";
import { isNavActive, NAV_ITEMS, type NavItem } from "@/lib/navigation";
import { cn } from "@/lib/utils";

/** 탭 한 칸의 모양 */
const TAB = "relative flex h-14 w-full flex-col items-center justify-center gap-0.5 text-xs transition-colors";
const TAB_IDLE = "font-medium text-muted-foreground";
const TAB_ACTIVE = "font-bold text-primary";

/**
 * 모바일 하단 탭바 (768px 미만). 엄지가 닿는 아래쪽에 주요 이동을 둔다.
 * 탭 높이 56px(h-14), 375px에서 탭 폭 약 62px이라 터치 영역 44×44px 이상이다.
 * 현재 탭은 색뿐 아니라 굵기와 위쪽 막대로도 구분한다.
 * 본문이 가려지지 않도록 레이아웃이 같은 높이(BOTTOM_TAB_BAR_SPACE)만큼 아래 여백을 둔다.
 *
 * 앱(웹뷰)에서는 가장자리 여백을 두고 지도 위에 떠 있는 둥근 바로 둔다 (SCRUM-238). 지도는 탭바 아래까지 깔린다.
 * 앱 탭은 웹과 따로 지도·진단·홈·계약서·MY 다섯 개다(AppTabs). 체크리스트·지원정책은 오른쪽 위 ≡ 사이드바(AppSidebar)에 둔다.
 * 지도 화면의 하단 분석창은 이 탭바 뒤에 겹쳐 깔린다.
 * 앱인지는 `<html data-app>`(app: 변형)로 가려 첫 화면부터 앱 모양으로 그린다.
 */
export function BottomTabBar({ items = NAV_ITEMS }: { items?: readonly NavItem[] }) {
  const pathname = usePathname() ?? "/";
  const { prompt } = useRequireLogin();

  return (
    <nav
      aria-label="하단 메뉴"
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden",
        // 앱: 태블릿 폭에서도 헤더가 없으므로 숨기지 않고, 가장자리에서 띄운 둥근 바로 그린다
        "app:block app:inset-x-edge app:bottom-[calc(var(--edge)+env(safe-area-inset-bottom))] app:overflow-hidden app:rounded-full app:border app:border-border app:bg-white app:pb-0 app:shadow-[0_0_0_1px_rgb(41_31_27/0.04),0_-2px_12px_rgb(41_31_27/0.06),0_2px_6px_rgb(41_31_27/0.09),0_10px_28px_rgb(41_31_27/0.16)] app:backdrop-blur-none",
      )}
    >
      <ul className="grid auto-cols-fr grid-flow-col app:hidden">
        {items.map((item) => {
          const active = isNavActive(pathname, item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                // 로그아웃 상태로 보호 화면을 누르면 이동 대신 로그인 필요 안내 창을 띄운다
                onClick={(event) => {
                  if (prompt(item.href)) event.preventDefault();
                }}
                className={cn(TAB, active ? TAB_ACTIVE : TAB_IDLE)}
              >
                {active && (
                  <span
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
      </ul>
      <AppTabs pathname={pathname} />
    </nav>
  );
}

/** 앱 탭 한 칸의 안쪽(선택 막대·아이콘·이름) */
function TabFace({ active, icon, label }: { active: boolean; icon: ReactNode; label: string }) {
  return (
    <>
      {active && <span aria-hidden="true" className="absolute inset-x-6 top-1 h-0.5 rounded-full bg-primary" />}
      {icon}
      {label}
    </>
  );
}

const APP_TAB_ITEMS = {
  map: NAV_ITEMS.find((item) => item.href === "/explore")!,
  diagnose: NAV_ITEMS.find((item) => item.href === "/diagnose")!,
  contract: NAV_ITEMS.find((item) => item.href === "/contract")!,
};

/**
 * 앱(웹뷰) 하단 탭: 지도·진단·홈·계약서·MY (SCRUM-238 비교안). 웹에서는 그리지 않는다.
 * - 홈: 지도 초기 화면. 지도로 가서 열린 분석창을 접고 지도만 보여 준다(MAP_HOME_EVENT). 조건은 지우지 않는다.
 * - MY: 웹 헤더 계정 메뉴와 같은 메뉴(로그인 또는 마이페이지·로그아웃)를 탭바 위로 연다.
 */
function AppTabs({ pathname }: { pathname: string }) {
  const { prompt } = useRequireLogin();
  const onMap = pathname === "/" || isNavActive(pathname, "/explore");

  function linkTab(item: NavItem) {
    const active = isNavActive(pathname, item.href);
    return (
      <li key={item.href}>
        <Link
          href={item.href}
          aria-current={active ? "page" : undefined}
          onClick={(event) => {
            if (prompt(item.href)) event.preventDefault();
          }}
          className={cn(TAB, active ? TAB_ACTIVE : TAB_IDLE)}
        >
          <TabFace active={active} icon={<NavIcon name={item.icon} className="size-5" />} label={item.shortLabel} />
        </Link>
      </li>
    );
  }

  const homeActive = pathname === "/";
  const myActive = isNavActive(pathname, MY_REPORT_PATHS.home);

  return (
    <ul className="hidden auto-cols-fr grid-flow-col app:grid">
      {linkTab(APP_TAB_ITEMS.map)}
      {linkTab(APP_TAB_ITEMS.diagnose)}
      <li>
        <Link
          href="/"
          aria-current={homeActive ? "page" : undefined}
          aria-label="홈: 지도 처음 화면"
          onClick={() => {
            // 이미 지도 화면이면 화면을 새로 열지 않으므로, 열린 분석창을 접으라고 알린다
            if (onMap) window.dispatchEvent(new Event(MAP_HOME_EVENT));
          }}
          className={cn(TAB, homeActive ? TAB_ACTIVE : TAB_IDLE)}
        >
          <TabFace active={homeActive} icon={<House className="size-5" aria-hidden="true" />} label="홈" />
        </Link>
      </li>
      {linkTab(APP_TAB_ITEMS.contract)}
      <li>
        <AppMyMenu
          trigger={
            <button type="button" aria-label="MY: 마이페이지" className={cn(TAB, myActive ? TAB_ACTIVE : TAB_IDLE)}>
              <TabFace active={myActive} icon={<UserRound className="size-5" aria-hidden="true" />} label="MY" />
            </button>
          }
        />
      </li>
    </ul>
  );
}

/** 하단 탭바 높이와 홈 바 영역만큼의 아래 여백. 탭바가 보이는 폭(앱은 모든 폭, 떠 있는 바의 여백 포함)에서 적용한다 */
export const BOTTOM_TAB_BAR_SPACE = "pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0 app:pb-tabbar";
