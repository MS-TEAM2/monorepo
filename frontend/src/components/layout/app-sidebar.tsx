"use client";

import { CircleHelp, History, LogIn, LogOut, Menu, UserRound, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";

import { useRequireLogin } from "@/components/auth/login-required";
import { useCoachPage } from "@/components/coach/coach-help";
import { openCoach } from "@/components/coach/coach-events";
import { SampleDataBadge } from "@/components/feedback/sample-data";
import { useLogout } from "@/components/layout/header-account";
import { NavIcon } from "@/components/layout/nav-icon";
import { Mascot } from "@/components/mascot";
import { useRecordPages } from "@/components/screens/use-my-records";
import { SCREEN_PATHS } from "@/components/screens/use-go-screen";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { listContracts } from "@/lib/api/contracts";
import { listDiagnoses } from "@/lib/api/diagnoses";
import { usesMock } from "@/lib/api/mock";
import { MAP_HOME_EVENT } from "@/lib/app-mode";
import { contractRecordHref } from "@/lib/contract-records";
import { MY_REPORT_PATHS } from "@/lib/my-report-view";
import { isAppTab, isNavActive, NAV_ITEMS } from "@/lib/navigation";
import { isFirstLoad } from "@/lib/record-pages";
import { recentRecords, type RecordEntry } from "@/lib/record-search";
import { menuHref } from "@/lib/return-to";
import { reportHref } from "@/lib/routes";
import { getSessionStatus } from "@/lib/session";
import { useSessionStatus } from "@/lib/use-session";
import { cn } from "@/lib/utils";

/** 지도 위 다른 떠 있는 버튼과 같은 높이(--ctrl-h)의 동그란 버튼 */
const CIRCLE =
  "inline-flex size-ctrl items-center justify-center rounded-full border border-border bg-card/95 text-foreground shadow-float transition-colors hover:text-primary app:will-change-transform";
/** 사이드바 메뉴 한 줄 */
const MENU_ROW = "flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] transition-colors";
/** 사이드바 안의 아이콘 버튼 */
const ICON_BUTTON =
  "inline-flex size-11 items-center justify-center rounded-full text-ink-600 transition-colors hover:bg-primary-soft hover:text-primary";

/** 사이드바 최근 기록 수. 진단·계약을 이만큼씩 받아 합친 뒤 최신 것부터 보여 준다 */
const SIDEBAR_RECENT = 3;
/** 예시 모드에서는 A10·A32 예시 응답이 보여서 표시를 붙인다 */
const RECORDS_SAMPLE = usesMock("/api/v1/diagnoses") || usesMock("/api/v1/contracts");

/** 기록을 누르면 마이페이지와 같이 연다: 진단은 결과 화면(A11), 계약은 계약서 화면의 기록 흐름 */
export function recordHref(entry: RecordEntry): string {
  return entry.kind === "diagnosis" ? reportHref(entry.id) : contractRecordHref(entry.item);
}

/**
 * 사이드바의 최근 분석기록 (SCRUM-284). 서버 목록(A10·A32)을 진단·계약 3개씩 받아 합친다.
 * 메뉴가 열려 있고 로그인했을 때만 그려지므로, 그때만 부른다.
 */
function SidebarRecords({ onOpen }: { onOpen: (entry: RecordEntry) => void }) {
  const diagnoses = useRecordPages(listDiagnoses, SIDEBAR_RECENT);
  const contracts = useRecordPages(listContracts, SIDEBAR_RECENT);
  if (isFirstLoad(diagnoses) || isFirstLoad(contracts)) {
    return <SidebarRecordsLoading />;
  }
  if (diagnoses.error || contracts.error) {
    return (
      <SidebarRecordsFailed
        onRetry={() => {
          if (diagnoses.error) diagnoses.retry();
          if (contracts.error) contracts.retry();
        }}
      />
    );
  }
  return (
    <SidebarRecordList entries={recentRecords(diagnoses.items, contracts.items, SIDEBAR_RECENT)} onOpen={onOpen} />
  );
}

export function SidebarRecordsLoading() {
  return (
    <div role="status" aria-label="분석기록을 불러오는 중" className="space-y-1 px-3 py-2">
      {[0, 1, 2].map((key) => (
        <Skeleton key={key} className="h-7 rounded-lg" />
      ))}
    </div>
  );
}

export function SidebarRecordsFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="flex items-center justify-between gap-2 px-3 py-1 text-sm text-ink-500">
      <span>기록을 불러오지 못했어요.</span>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex min-h-11 shrink-0 items-center rounded-xl px-2 font-bold text-primary hover:bg-primary-soft"
      >
        다시 시도
      </button>
    </div>
  );
}

export function SidebarRecordList({
  entries,
  onOpen,
  sample = RECORDS_SAMPLE,
}: {
  entries: RecordEntry[];
  onOpen: (entry: RecordEntry) => void;
  sample?: boolean;
}) {
  if (entries.length === 0) {
    return <p className="px-3 py-2 text-sm text-ink-500">아직 분석기록이 없어요. 상권을 골라 진단해 보세요.</p>;
  }
  return (
    <ul>
      {entries.map((entry) => (
        <li key={`${entry.kind}:${entry.id}`}>
          <button
            type="button"
            onClick={() => onOpen(entry)}
            className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm text-foreground transition-colors hover:bg-secondary"
          >
            <span className="min-w-0 truncate">{entry.title}</span>
            {sample && <SampleDataBadge className="shrink-0" />}
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * 앱(웹뷰) 사이드바 (SCRUM-238 비교안). 오른쪽 위 ≡ 버튼으로 열고, 오른쪽에서 나온다. 왼쪽 위에는 앱 로고를 둔다.
 * 위에 로고·이름·닫기를 한 줄로 두고, 메뉴(지도·창업 진단·계약서 검토·체크리스트·지원정책), 최근 분석기록, 맨 아래 로그인·로그아웃을 둔다.
 * 웹에서는 그리지 않는다.
 */
export function AppSidebar() {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const session = useSessionStatus();
  const { prompt, navigate, openLogin } = useRequireLogin();
  const { busy, logout } = useLogout();
  const [open, setOpen] = useState(false);
  // 사용법 안내가 있는 화면(지도·진단·계약서·체크리스트)에서만 메뉴에 `이 화면 사용법`을 보인다
  const coachPage = useCoachPage();
  const loggedIn = session === "logged_in";
  const onMap = isNavActive(pathname, SCREEN_PATHS.map);

  return (
    <>
      {/* 앱(지도 밖): 위 로고·메뉴 버튼 뒤를 바탕색으로 덮어, 스크롤한 내용과 위에 붙은 단계 표시가 겹쳐 보이지 않게 한다 */}
      {!onMap && pathname !== "/" && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 z-10 hidden h-[calc(var(--safe-top)+var(--edge)*2+var(--ctrl-h))] bg-gradient-to-b from-background from-70% to-background/0 app:block"
        />
      )}
      {/* 위 왼쪽: 앱 로고. 누르면 지도 처음 화면(열린 분석창을 접는다) */}
      <Link
        href="/"
        aria-label="전지적 창업시점 홈"
        onClick={() => {
          if (onMap) window.dispatchEvent(new Event(MAP_HOME_EVENT));
        }}
        className="fixed top-edge-top left-edge z-40 hidden h-ctrl items-center gap-1.5 rounded-full border border-border bg-card/95 pr-3.5 pl-1.5 shadow-float app:inline-flex app:will-change-transform"
      >
        <Mascot className="size-8 shrink-0" />
        <span className="text-[15px] font-extrabold tracking-tight text-primary">전지적 창업시점</span>
      </Link>

      {/* 위 오른쪽: ≡ 메뉴. 사이드바는 오른쪽에서 나온다 */}
      <button
        type="button"
        aria-label="메뉴 열기"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className={cn(CIRCLE, "fixed top-edge-top right-edge z-40 hidden app:inline-flex")}
      >
        <Menu className="size-5" aria-hidden="true" />
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="right"
          hideClose
          aria-describedby={undefined}
          // 열고 닫을 때 끊기지 않게: 기본 transition(모든 속성)과 미끄러짐 애니메이션이 겹치지 않도록 transition 을 끄고,
          // 미리 GPU 층으로 올려 두며, 열 때는 iOS 시트처럼 감속하는 곡선을 쓴다
          className="w-[84%] max-w-80 gap-0 rounded-l-card border-border pt-[var(--safe-top)] pb-[var(--safe-bottom)] transition-none will-change-transform [backface-visibility:hidden] data-[state=open]:duration-300 data-[state=open]:ease-[cubic-bezier(0.32,0.72,0,1)] data-[state=closed]:duration-200 data-[state=closed]:ease-in"
        >
          {/* 로고·서비스 이름·닫기(✕)를 한 줄에 세로 가운데로 맞춘다. 닫기는 여는 버튼과 같은 오른쪽에 둔다 */}
          <div className="flex items-center gap-3 py-3 pr-3 pl-5">
            <Mascot className="size-10 shrink-0" />
            <SheetTitle className="min-w-0 flex-1 truncate text-lg leading-none font-extrabold text-primary">
              전지적 창업시점
            </SheetTitle>
            {/* 열린 동안은 닫기(✕)로 보인다. 열릴 때 살짝 돌며 나타나 ≡ 가 ✕ 로 바뀐 것처럼 보인다 */}
            <button type="button" aria-label="메뉴 닫기" onClick={() => setOpen(false)} className={ICON_BUTTON}>
              <X
                className="size-5 motion-safe:animate-in motion-safe:spin-in-90 motion-safe:fade-in motion-safe:duration-300"
                aria-hidden="true"
              />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto border-t border-border">
            <nav aria-label="메뉴" className="px-3 py-2">
              <ul className="space-y-0.5">
                {NAV_ITEMS.filter(isAppTab).map((item) => {
                  const active = isNavActive(pathname, item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        onClick={(event) => {
                          setOpen(false);
                          // 로그아웃 상태의 창업 진단은 예시 결과 미리보기로 간다 (SCRUM-328)
                          const target = menuHref(item.href, getSessionStatus());
                          if (target !== item.href) {
                            event.preventDefault();
                            if (!isNavActive(pathname, target)) router.push(target);
                            return;
                          }
                          // 로그아웃 상태로 보호 화면을 누르면 이동 대신 로그인 필요 안내 창을 띄운다
                          if (prompt(item.href)) event.preventDefault();
                        }}
                        className={cn(
                          MENU_ROW,
                          active
                            ? "bg-primary-soft font-extrabold text-primary"
                            : "font-bold text-foreground hover:bg-secondary",
                        )}
                      >
                        <NavIcon
                          name={item.icon}
                          className={cn("size-[18px]", active ? "text-primary" : "text-ink-500")}
                        />
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
                {/* 메뉴 맨 아래 마이페이지: 하단 탭 MY 와 같이 바로 마이페이지로 간다. 로그아웃 상태면 로그인 창을 띄운다 */}
                <li>
                  <Link
                    href={MY_REPORT_PATHS.home}
                    aria-current={isNavActive(pathname, MY_REPORT_PATHS.home) ? "page" : undefined}
                    onClick={(event) => {
                      setOpen(false);
                      if (prompt(MY_REPORT_PATHS.home)) event.preventDefault();
                    }}
                    className={cn(
                      MENU_ROW,
                      isNavActive(pathname, MY_REPORT_PATHS.home)
                        ? "bg-primary-soft font-extrabold text-primary"
                        : "font-bold text-foreground hover:bg-secondary",
                    )}
                  >
                    <UserRound className="size-[18px] text-ink-500" aria-hidden="true" />
                    마이페이지
                  </Link>
                </li>
                {coachPage && (
                  <li>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        // 메뉴가 접힌 뒤(0.2초)에 안내 창을 열어 두 창이 겹쳐 보이지 않게 한다
                        window.setTimeout(() => openCoach(coachPage), 320);
                      }}
                      className={cn(MENU_ROW, "font-bold text-foreground hover:bg-secondary")}
                    >
                      <CircleHelp className="size-[18px] text-ink-500" aria-hidden="true" />이 화면 사용법
                    </button>
                  </li>
                )}
              </ul>
            </nav>

            <section aria-labelledby="sidebar-records" className="border-t border-border px-3 py-2">
              <div className="flex items-center justify-between pl-3">
                <h2 id="sidebar-records" className="text-sm font-bold text-ink-500">
                  분석기록
                </h2>
                <button
                  type="button"
                  aria-label="분석기록 전체 보기"
                  onClick={() => {
                    setOpen(false);
                    navigate(MY_REPORT_PATHS.home);
                  }}
                  className={ICON_BUTTON}
                >
                  <History className="size-5" aria-hidden="true" />
                </button>
              </div>
              {loggedIn ? (
                <SidebarRecords
                  onOpen={(entry) => {
                    setOpen(false);
                    navigate(recordHref(entry));
                  }}
                />
              ) : (
                <p className="px-3 py-2 text-sm text-ink-500">로그인하면 분석기록이 보여요.</p>
              )}
            </section>
          </div>

          {/* 계정: 메뉴 맨 아래에 작게 둔다 */}
          <div className="border-t border-border px-3 py-2">
            {loggedIn ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setOpen(false);
                  void logout();
                }}
                className={cn(MENU_ROW, "text-sm font-bold text-ink-600 hover:bg-secondary disabled:opacity-60")}
              >
                <LogOut className="size-[18px] text-ink-500" aria-hidden="true" />
                {busy ? "로그아웃 중…" : "로그아웃"}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  openLogin();
                }}
                className={cn(MENU_ROW, "text-sm font-bold text-primary hover:bg-primary-soft")}
              >
                <LogIn className="size-[18px]" aria-hidden="true" />
                로그인
              </button>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
