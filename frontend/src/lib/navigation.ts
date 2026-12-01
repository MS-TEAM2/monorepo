/**
 * 공통 메뉴 목록. 상단 메뉴(넓은 화면)와 하단 탭바(모바일)가 함께 쓴다.
 * 경로는 Notion 기획서 3장 화면 목록을 따른다. 지원정책(/policy)은 화면 목록에 없지만 팀 회의에서 추가했다.
 * 홈(/)은 헤더 로고로 이동하므로 메뉴에 넣지 않는다.
 */

export type NavIconName = "explore" | "diagnose" | "contract" | "guide" | "policy" | "data";

export type NavItem = {
  href: string;
  /** 상단 메뉴 이름 */
  label: string;
  /** 하단 탭 이름. 375px에서 탭 폭(약 62px)에 한 줄로 들어가도록 4글자 이내 */
  shortLabel: string;
  icon: NavIconName;
};

export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/explore", label: "상권 지도", shortLabel: "지도", icon: "explore" },
  { href: "/diagnose", label: "창업 진단", shortLabel: "진단", icon: "diagnose" },
  { href: "/contract", label: "계약서 검토", shortLabel: "계약서", icon: "contract" },
  // 이름은 팀 합의(2026-11-30)로 `창업 가이드` → `체크리스트`. 하단 탭은 4글자 제한이라 `체크`
  { href: "/guide", label: "체크리스트", shortLabel: "체크", icon: "guide" },
  { href: "/policy", label: "지원정책", shortLabel: "지원정책", icon: "policy" },
  { href: "/about-data", label: "데이터·한계", shortLabel: "데이터", icon: "data" },
];

/**
 * 상단 헤더 메뉴. 데이터·한계(S11)는 헤더에서 빼고 하단 탭과 `내 계정` 메뉴로 들어간다 (SCRUM-193).
 * 그 자리에는 로그인·계정 메뉴가 온다.
 */
export const HEADER_NAV_ITEMS: readonly NavItem[] = NAV_ITEMS.filter((item) => item.href !== "/about-data");

/**
 * 앱(웹뷰) 사이드바 메뉴에 보이는 메뉴인지. 지도·진단·계약서·체크리스트·지원정책이다.
 * 데이터·한계(S11)는 앱에서 뺀다 (SCRUM-238). 앱 하단 탭(지도·진단·홈·계약서·MY)은 bottom-tab-bar 가 따로 정한다.
 */
export function isAppTab(item: NavItem): boolean {
  return item.href !== "/about-data";
}

/** 현재 경로가 메뉴 경로이거나 그 하위 경로면 활성. 끝 슬래시는 무시한다. */
export function isNavActive(pathname: string, href: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (href === "/") return path === "/";
  return path === href || path.startsWith(`${href}/`);
}
