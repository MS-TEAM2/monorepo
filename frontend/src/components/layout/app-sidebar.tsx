"use client";

import { History, LogIn, LogOut, Menu, Search, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo, useState, useSyncExternalStore } from "react";

import { useRequireLogin } from "@/components/auth/login-required";
import { SampleDataBadge } from "@/components/feedback/sample-data";
import { useLogout } from "@/components/layout/header-account";
import { NavIcon } from "@/components/layout/nav-icon";
import { Mascot } from "@/components/mascot";
import { useStartup } from "@/components/screens/startup-provider";
import { SCREEN_PATHS } from "@/components/screens/use-go-screen";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { MAP_HOME_EVENT } from "@/lib/app-mode";
import {
  contractSnapshotFor,
  diagnosisSnapshotFor,
  parseMyReports,
  readMyReportsRaw,
  sampleReports,
  subscribeMyReports,
  type MyReports,
} from "@/lib/my-report";
import { MY_REPORT_PATHS } from "@/lib/my-report-view";
import { isAppTab, isNavActive, NAV_ITEMS } from "@/lib/navigation";
import {
  highlightParts,
  KIND_LABEL,
  recentRecords,
  searchRecords,
  type RecordEntry,
  type RecordHit,
} from "@/lib/record-search";
import { useSessionStatus } from "@/lib/use-session";
import { cn } from "@/lib/utils";

/** 지도 위 다른 떠 있는 버튼과 같은 높이(--ctrl-h)의 동그란 버튼 */
const CIRCLE =
  "inline-flex size-ctrl items-center justify-center rounded-full border border-border bg-card/95 text-foreground shadow-float backdrop-blur-md transition-colors hover:text-primary app:will-change-transform";
/** 사이드바 메뉴 한 줄 */
const MENU_ROW = "flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] transition-colors";
/** 사이드바 안의 아이콘 버튼 */
const ICON_BUTTON =
  "inline-flex size-11 items-center justify-center rounded-full text-ink-600 transition-colors hover:bg-primary-soft hover:text-primary";

/** 이 브라우저의 분석기록 + 화면 시안용 예시 기록 (분석기록 화면과 같은 목록) */
function useReports(): MyReports {
  const [now] = useState(() => new Date());
  const raw = useSyncExternalStore(
    subscribeMyReports,
    () => readMyReportsRaw(),
    () => null,
  );
  return useMemo(() => {
    const own = parseMyReports(raw, now);
    const samples = sampleReports(now);
    return {
      diagnoses: [...own.diagnoses, ...samples.diagnoses],
      contracts: [...own.contracts, ...samples.contracts],
    };
  }, [raw, now]);
}

/** 기록을 누르면 분석기록 화면과 같은 방법으로 그 결과를 다시 연다 */
function useOpenRecord(reports: MyReports) {
  const { navigate } = useRequireLogin();
  const { openDiagnosis, openContract } = useStartup();
  return (entry: RecordEntry) => {
    if (entry.kind === "diagnosis") {
      const record = reports.diagnoses.find((d) => d.id === entry.id);
      if (!record) return;
      openDiagnosis(diagnosisSnapshotFor(record));
      navigate(SCREEN_PATHS.report);
      return;
    }
    const record = reports.contracts.find((c) => c.id === entry.id);
    if (!record) return;
    openContract(contractSnapshotFor(record, reports));
    navigate(SCREEN_PATHS.contract);
  };
}

/**
 * 앱(웹뷰) 사이드바 (SCRUM-238 비교안). 오른쪽 위 ≡ 버튼으로 열고, 오른쪽에서 나온다. 왼쪽 위에는 앱 로고를 둔다.
 * 메뉴(지도·창업 진단·계약서 검토·체크리스트·지원정책), 최근 분석기록을 둔다. 로그인·로그아웃은 위쪽 상태 줄에서 한다.
 * 돋보기는 분석기록 단어 검색 창(RecordSearchSheet)을 연다. 웹에서는 그리지 않는다.
 */
export function AppSidebar() {
  const pathname = usePathname() ?? "/";
  const session = useSessionStatus();
  const { prompt, navigate, openLogin } = useRequireLogin();
  const { busy, logout } = useLogout();
  const reports = useReports();
  const openRecord = useOpenRecord(reports);
  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const recent = recentRecords(reports, 3);
  const loggedIn = session === "logged_in";
  const onMap = isNavActive(pathname, SCREEN_PATHS.map);

  return (
    <>
      {/* 위 왼쪽: 앱 로고. 누르면 지도 처음 화면(열린 분석창을 접는다) */}
      <Link
        href="/"
        aria-label="전지적 창업시점 홈"
        onClick={() => {
          if (onMap) window.dispatchEvent(new Event(MAP_HOME_EVENT));
        }}
        className="fixed top-edge-top left-edge z-40 hidden h-ctrl items-center gap-1.5 rounded-full border border-border bg-card/95 pr-3.5 pl-1.5 shadow-float backdrop-blur-md app:inline-flex app:will-change-transform"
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
          {/* 오른쪽에서 나오므로 닫기(≡)는 여는 버튼과 같은 오른쪽에 둔다 */}
          <div className="flex items-center justify-between px-3 pt-3">
            <button
              type="button"
              aria-label="분석기록 검색"
              onClick={() => {
                setOpen(false);
                setSearchOpen(true);
              }}
              className={cn(ICON_BUTTON, "text-primary")}
            >
              <Search className="size-5" aria-hidden="true" />
            </button>
            <button type="button" aria-label="메뉴 닫기" onClick={() => setOpen(false)} className={ICON_BUTTON}>
              <Menu className="size-5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-3 px-5 pt-2 pb-4">
            <Mascot className="size-10 shrink-0" />
            <div className="min-w-0 flex-1">
              <SheetTitle className="truncate text-lg font-extrabold text-primary">전지적 창업시점</SheetTitle>
              <div className="mt-0.5 flex w-full items-center gap-1.5 text-sm text-ink-600">
                {loggedIn ? "로그인됨" : "로그인 전"}
                <span
                  aria-hidden="true"
                  className={cn("size-2 rounded-full", loggedIn ? "bg-success-500" : "bg-line-strong")}
                />
                {/* 로그인 상태 줄 오른쪽 끝에서 로그아웃·로그인한다. 테두리 버튼은 32px, 누르는 영역은 둘레를 넓혀 44px 로 둔다 */}
                {loggedIn ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setOpen(false);
                      void logout();
                    }}
                    className="relative ml-auto inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-bold transition-colors after:absolute after:-inset-1.5 after:content-[''] border-input bg-card text-ink-600 hover:border-brand-light hover:text-primary disabled:opacity-60"
                  >
                    <LogOut className="size-3.5" aria-hidden="true" />
                    {busy ? "로그아웃 중…" : "로그아웃"}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      openLogin();
                    }}
                    className="relative ml-auto inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-bold transition-colors after:absolute after:-inset-1.5 after:content-[''] border-brand-200 bg-primary-soft text-primary hover:bg-brand-100"
                  >
                    <LogIn className="size-3.5" aria-hidden="true" />
                    로그인
                  </button>
                )}
              </div>
            </div>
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
              {recent.length === 0 ? (
                <p className="px-3 py-2 text-sm text-ink-500">아직 분석기록이 없어요. 상권을 골라 진단해 보세요.</p>
              ) : (
                <ul>
                  {recent.map((entry) => (
                    <li key={`${entry.kind}:${entry.id}`}>
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          openRecord(entry);
                        }}
                        className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm text-foreground transition-colors hover:bg-secondary"
                      >
                        <span className="min-w-0 truncate">{entry.title}</span>
                        {entry.sample && <SampleDataBadge className="shrink-0" />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </SheetContent>
      </Sheet>

      <RecordSearchSheet
        open={searchOpen}
        onOpenChange={setSearchOpen}
        reports={reports}
        onOpenRecord={(entry) => {
          setSearchOpen(false);
          openRecord(entry);
        }}
      />
    </>
  );
}

function Highlighted({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightParts(text, query).map((part, i) =>
        part.match ? (
          <mark key={i} className="rounded bg-primary-soft px-0.5 font-bold text-primary">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  );
}

/**
 * 분석기록 단어 검색 창. 진단(동·주소·업종)과 계약서(항목·값·계약서 원문)에서 입력한 단어를 찾고,
 * 고르면 그 기록을 다시 연다. 키보드가 아래를 가리므로 위에서 내려오는 창으로 둔다.
 */
function RecordSearchSheet({
  open,
  onOpenChange,
  reports,
  onOpenRecord,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reports: MyReports;
  onOpenRecord: (entry: RecordEntry) => void;
}) {
  const [query, setQuery] = useState("");
  const hits: RecordHit[] = useMemo(() => searchRecords(reports, query), [reports, query]);
  const typed = query.trim().length > 0;

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setQuery("");
      }}
    >
      <SheetContent
        side="top"
        aria-describedby={undefined}
        className="max-h-[85dvh] gap-0 rounded-b-card pt-[var(--safe-top)]"
      >
        <div className="p-4 pr-14">
          <SheetTitle className="text-lg font-extrabold text-foreground">분석기록 검색</SheetTitle>
          <form role="search" onSubmit={(event) => event.preventDefault()} className="relative mt-3">
            <label htmlFor="record-search" className="sr-only">
              분석기록에서 찾을 단어
            </label>
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-ink-400"
              aria-hidden="true"
            />
            <input
              id="record-search"
              type="search"
              autoFocus
              autoComplete="off"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="동 이름, 업종, 계약서 단어 (예: 권리금)"
              className="h-12 w-full rounded-2xl border border-input bg-card pr-3 pl-11 text-base text-foreground placeholder:text-ink-400 focus-visible:border-brand-light focus-visible:outline-none"
            />
          </form>
        </div>

        <div className="min-h-0 overflow-y-auto border-t border-border px-2 pb-4">
          <p aria-live="polite" className="px-3 pt-3 pb-1 text-sm text-ink-500">
            {!typed
              ? "진단한 동·업종이나 계약서 안의 단어로 찾을 수 있어요."
              : hits.length > 0
                ? `기록 ${hits.length}개를 찾았어요.`
                : `'${query.trim()}'이(가) 들어 있는 기록이 없어요. 동 이름이나 보증금·월세 같은 계약서 항목으로 찾아보세요.`}
          </p>
          {typed && hits.length > 0 && (
            <ul>
              {hits.map((hit) => (
                <li key={`${hit.kind}:${hit.id}`}>
                  <button
                    type="button"
                    onClick={() => onOpenRecord(hit)}
                    className="flex min-h-12 w-full flex-col items-start gap-0.5 rounded-2xl px-3 py-2.5 text-left transition-colors hover:bg-secondary"
                  >
                    <span className="flex w-full min-w-0 items-center gap-2">
                      <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-xs font-bold text-ink-600">
                        {KIND_LABEL[hit.kind]}
                      </span>
                      <span className="min-w-0 truncate font-bold text-foreground">
                        <Highlighted text={hit.title.replace(/^[^:]+:\s*/, "")} query={query} />
                      </span>
                      {hit.sample && <SampleDataBadge className="ml-auto shrink-0" />}
                    </span>
                    {hit.snippet && (
                      <span className="line-clamp-2 text-sm text-ink-500">
                        <Highlighted text={hit.snippet} query={query} />
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
