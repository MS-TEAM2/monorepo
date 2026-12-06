"use client";

import {
  Calculator,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  FileText,
  Settings,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";

import { ErrorNotice } from "@/components/feedback/error-notice";
import { SampleDataBadge } from "@/components/feedback/sample-data";
import { notify } from "@/components/feedback/toast";
import { MyAccountMenu, MyProfileCard } from "@/components/screens/my-account-menu";
import { MyChecklistCard } from "@/components/screens/my-checklist-card";
import { PageIntro } from "@/components/screens/page-intro";
import { PageShell } from "@/components/screens/page-shell";
import { useRequireLogin } from "@/components/auth/login-required";
import { useStartup } from "@/components/screens/startup-provider";
import { SCREEN_PATHS } from "@/components/screens/use-go-screen";
import {
  BulkDeleteBar,
  SelectToggle,
  useBulkDelete,
  type BulkDeleteState,
} from "@/components/screens/record-bulk-delete";
import { useRecordPages, useRecordPagination } from "@/components/screens/use-my-records";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { NavIcon } from "@/components/layout/nav-icon";
import { bulkDeleteContracts, listContracts, peekContracts, type ContractListItem } from "@/lib/api/contracts";
import { bulkDeleteDiagnoses, listDiagnoses, peekDiagnoses, type DiagnosisListItem } from "@/lib/api/diagnoses";
import type { ApiErrorKind } from "@/lib/api/errors";
import { contractRecordHref } from "@/lib/contract-records";
import { PRIVACY_NOTES } from "@/lib/data-status";
import { resetCoach } from "@/lib/coach-marks";
import { MORE_NAV_ITEMS } from "@/lib/navigation";
import { CATEGORIES } from "@/lib/mock/startup/data";
import { daysLeft, formatRecordTime, MY_REPORT_PATHS, MY_REPORT_PREVIEW_COUNT } from "@/lib/my-report-view";
import {
  ALL_PAGE_SIZE,
  hasMoreThan,
  isFirstLoad,
  MY_PAGE_FETCH_LIMIT,
  PAGE_NUMBER_WINDOW_COMPACT,
  pageWindow,
  recordCountLabel,
  type RecordPage,
} from "@/lib/record-pages";
import { isSelectionFull } from "@/lib/record-selection";
import { reportHref } from "@/lib/routes";
import { isSampleRecord } from "@/lib/sample-records";
import { cn } from "@/lib/utils";

const CONTRACT_STATUS: Record<ContractListItem["status"], { label: string; tone: string }> = {
  processing: { label: "분석 중", tone: "bg-secondary text-ink-600" },
  needs_review: { label: "확인 필요", tone: "bg-primary-soft text-primary" },
  confirmed: { label: "손익 반영", tone: "bg-success-soft text-success-700" },
  failed: { label: "분석 실패", tone: "bg-destructive-soft text-destructive" },
};

function categoryLabel(id: string): string {
  return CATEGORIES.find((category) => category.id === id)?.label ?? id;
}

function ReportSection({
  id,
  icon,
  title,
  count,
  moreHref,
  action,
  children,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  /** 전체 개수 `3건`. 아직 받지 못했으면 null(숨긴다) */
  count: string | null;
  /** 최신 몇 개만 보여 줄 때 전체 보기 페이지 주소 (SCRUM-248) */
  moreHref?: string;
  /** 제목 줄 오른쪽 동작(전체 보기의 `선택`). moreHref 와 함께 쓰지 않는다 */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-sm">
      <div className="flex items-center gap-2">
        <span className="flex size-9 items-center justify-center rounded-xl bg-primary-soft text-primary">{icon}</span>
        <h2 id={id} className="text-lg font-extrabold text-foreground">
          {title}
        </h2>
        {count !== null && (
          <span className="inline-flex items-center justify-center rounded-full bg-secondary px-2.5 py-0.5 text-xs font-bold text-ink-600 tabular-nums">
            {count}
          </span>
        )}
        {moreHref && (
          <Link
            href={moreHref}
            className="-mr-2 ml-auto inline-flex min-h-11 items-center gap-0.5 rounded-xl px-2 text-sm font-bold text-ink-600 hover:text-primary"
          >
            전체 보기
            <ChevronRight className="size-4" aria-hidden="true" />
          </Link>
        )}
        {action}
      </div>
      {children}
    </section>
  );
}

function EmptyState({ message, action, onAction }: { message: string; action: string; onAction: () => void }) {
  return (
    <div className="space-y-3 rounded-2xl border border-dashed border-line-strong bg-secondary p-5 text-center">
      <p className="text-sm text-ink-500">{message}</p>
      <button
        type="button"
        onClick={onAction}
        className="inline-flex min-h-11 items-center justify-center rounded-2xl border border-brand-200 bg-primary-soft px-4 text-sm font-bold text-primary transition-colors hover:bg-brand-100"
      >
        {action}
      </button>
    </div>
  );
}

/** 선택 모드에서 카드에 넘기는 값. 카드를 누르면 열지 않고 고르거나 푼다 (SCRUM-344) */
type RecordSelect = { checked: boolean; disabled: boolean; onToggle: () => void };

/** 선택 모드에서 목록이 받는 값 */
type ListSelect = Pick<BulkDeleteState, "selected" | "toggle">;

function recordSelect(select: ListSelect | undefined, id: string): RecordSelect | undefined {
  if (!select) return undefined;
  const checked = select.selected.has(id);
  return { checked, disabled: !checked && isSelectionFull(select.selected), onToggle: () => select.toggle(id) };
}

/**
 * 누르면 그 기록의 결과를 다시 여는 카드 (SCRUM-208).
 * 선택 모드(select)면 카드 전체가 체크박스의 이름표라 어디를 눌러도 고르거나 푼다 (SCRUM-344)
 */
function RecordButton({
  label,
  onOpen,
  select,
  children,
}: {
  label: string;
  onOpen: () => void;
  select?: RecordSelect;
  children: ReactNode;
}) {
  const checkboxId = useId();
  if (select) {
    return (
      <label
        htmlFor={checkboxId}
        className={cn(
          "flex w-full cursor-pointer items-start gap-3 rounded-2xl border bg-secondary p-4 text-left transition-colors",
          select.checked ? "border-primary bg-primary-soft" : "border-border",
          select.disabled && "cursor-not-allowed opacity-60",
        )}
      >
        <Checkbox
          id={checkboxId}
          checked={select.checked}
          disabled={select.disabled}
          onCheckedChange={select.onToggle}
          aria-label={label.replace(/ 보기$/, " 선택")}
          className="mt-0.5"
        />
        <div className="min-w-0 flex-1">{children}</div>
      </label>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      className="group block w-full rounded-2xl border border-border bg-secondary p-4 text-left transition-colors hover:border-brand-light hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary"
    >
      {children}
    </button>
  );
}

function RecordMeta({ createdAt, expiresAt, now }: { createdAt: string; expiresAt: string; now: Date }) {
  return (
    <p className="mt-1 text-xs text-ink-400 tabular-nums">
      {formatRecordTime(createdAt)} · {daysLeft(expiresAt, now)}일 뒤 삭제
    </p>
  );
}

type DiagnosisItem = DiagnosisListItem;
type ContractItem = ContractListItem;

function DiagnosisList({
  items,
  now,
  onOpen,
  select,
}: {
  items: readonly DiagnosisItem[];
  now: Date;
  onOpen: (item: DiagnosisItem) => void;
  select?: ListSelect;
}) {
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item.id}>
          <RecordButton
            label={`${item.dong_name} ${categoryLabel(item.category_id)} 진단 결과 보기`}
            onOpen={() => onOpen(item)}
            select={recordSelect(select, item.id)}
          >
            <div className="flex items-start justify-between gap-2">
              <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 font-bold text-foreground">
                <span>
                  {item.dong_name} · {categoryLabel(item.category_id)}
                </span>
                {isSampleRecord("diagnosis", item.id) && <SampleDataBadge />}
              </p>
              {!select && (
                <ChevronRight className="size-4 shrink-0 text-ink-400 group-hover:text-primary" aria-hidden="true" />
              )}
            </div>
            <p className="mt-0.5 truncate text-sm text-ink-500">{item.address}</p>
            <RecordMeta createdAt={item.created_at} expiresAt={item.expires_at} now={now} />
          </RecordButton>
        </li>
      ))}
    </ul>
  );
}

function ContractList({
  items,
  now,
  onOpen,
  select,
}: {
  items: readonly ContractItem[];
  now: Date;
  onOpen: (item: ContractItem) => void;
  select?: ListSelect;
}) {
  return (
    <ul className="space-y-2">
      {items.map((item) => {
        const status = CONTRACT_STATUS[item.status];
        return (
          <li key={item.id}>
            <RecordButton
              label="계약서 검토 결과 보기"
              onOpen={() => onOpen(item)}
              select={recordSelect(select, item.id)}
            >
              {/* 진단 항목과 같은 글자 크기: 제목(굵게) → 보조(작게) → 날짜(더 작게) */}
              <div className="flex items-start justify-between gap-2">
                <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 font-bold text-foreground">
                  <span>
                    임대차 계약서
                    {item.diagnosis && ` · ${categoryLabel(item.diagnosis.category_id)}`}
                  </span>
                  {isSampleRecord("contract", item.id) && <SampleDataBadge />}
                </p>
                {!select && (
                  <ChevronRight className="size-4 shrink-0 text-ink-400 group-hover:text-primary" aria-hidden="true" />
                )}
              </div>
              <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-sm text-ink-500">
                <span
                  className={cn(
                    "inline-flex items-center justify-center shrink-0 rounded-full px-2 py-0.5 text-xs font-bold",
                    status.tone,
                  )}
                >
                  {status.label}
                </span>
                <span className="truncate">
                  {item.diagnosis ? item.diagnosis.address : "진단과 연결하지 않은 계약서"}
                </span>
              </p>
              <RecordMeta createdAt={item.created_at} expiresAt={item.expires_at} now={now} />
            </RecordButton>
          </li>
        );
      })}
    </ul>
  );
}

/** 처음 불러오는 동안의 자리 표시. 기록 카드와 같은 높이로 세 칸 */
function RecordsSkeleton() {
  return (
    <div role="status" aria-label="기록을 불러오는 중" className="space-y-2">
      {[0, 1, 2].map((key) => (
        <Skeleton key={key} className="h-[84px] rounded-2xl" />
      ))}
    </div>
  );
}

/**
 * 기록 목록의 상태별 표시 (SCRUM-249). 처음 불러오는 중 → 자리 표시, 받은 것 없이 실패 → 오류 안내,
 * 빈 목록 → 빈 안내, 그 밖에는 목록. 받아 둔 항목이 있는데 다음 쪽이 실패하면 목록 아래에 오류 안내를 둔다
 */
export function RecordsState({
  records,
  context,
  empty,
  onRetry,
  onLogin,
  children,
}: {
  records: Pick<RecordPage<unknown>, "items" | "loading" | "error">;
  /** 오류 안내에 덧붙일 설명 */
  context: string;
  empty: ReactNode;
  onRetry: () => void;
  onLogin: () => void;
  /** 받아 둔 항목이 있을 때 그릴 목록 */
  children?: ReactNode;
}) {
  if (isFirstLoad(records)) return <RecordsSkeleton />;
  const notice = (error: ApiErrorKind, className?: string) => (
    <ErrorNotice kind={error} context={context} onRetry={onRetry} onLogin={onLogin} className={className} />
  );
  if (records.items.length === 0) return records.error ? notice(records.error) : empty;
  return (
    <>
      {children}
      {records.error && notice(records.error, "mt-2")}
    </>
  );
}

/**
 * 전체 보기의 쪽 번호. 한 쪽뿐이면 숨긴다. 번호는 지금 쪽 둘레로 PAGE_NUMBER_WINDOW 개(휴대폰 폭은
 * PAGE_NUMBER_WINDOW_COMPACT 개)까지 보여 주고 이전·다음으로 한 쪽씩 옮긴다. 누르는 영역은 44px 이다
 */
export function RecordPagination({
  page,
  count,
  onChange,
}: {
  page: number;
  count: number;
  onChange: (page: number) => void;
}) {
  if (count <= 1) return null;
  const compact = new Set(pageWindow(page, count, PAGE_NUMBER_WINDOW_COMPACT));
  const step =
    "inline-flex size-11 items-center justify-center rounded-xl text-sm font-bold tabular-nums transition-colors";
  return (
    <nav aria-label="목록 쪽 이동" className="flex items-center justify-center gap-1 pt-1">
      <button
        type="button"
        onClick={() => onChange(page - 1)}
        disabled={page <= 1}
        aria-label="이전 쪽"
        className={cn(step, "text-ink-600 hover:text-primary disabled:text-ink-300")}
      >
        <ChevronLeft className="size-5" aria-hidden="true" />
      </button>
      {pageWindow(page, count).map((number) => (
        <button
          key={number}
          type="button"
          onClick={() => onChange(number)}
          aria-current={number === page ? "page" : undefined}
          aria-label={`${number}쪽`}
          className={cn(
            step,
            !compact.has(number) && "max-sm:hidden",
            number === page
              ? "bg-primary text-primary-foreground"
              : "text-ink-600 hover:bg-secondary hover:text-primary",
          )}
        >
          {number}
        </button>
      ))}
      <button
        type="button"
        onClick={() => onChange(page + 1)}
        disabled={page >= count}
        aria-label="다음 쪽"
        className={cn(step, "text-ink-600 hover:text-primary disabled:text-ink-300")}
      >
        <ChevronRight className="size-5" aria-hidden="true" />
      </button>
    </nav>
  );
}

/** 마이페이지와 전체 보기 페이지가 함께 쓰는 동작. 기록을 누르면 서버 기록을 다시 연다 (SCRUM-249) */
function useRecordActions() {
  const { navigate, openLogin } = useRequireLogin();
  const { resetAll, startNewDiagnosis, startNewContract, forgetDiagnoses } = useStartup();
  const [now] = useState(() => new Date());
  return {
    now,
    resetAll,
    forgetDiagnoses,
    openLogin: () => openLogin(),
    // 새로 진단·검토는 이전 입력 없이 각 기능의 첫 단계부터 시작한다 (SCRUM-208)
    newDiagnosis: () => {
      startNewDiagnosis();
      navigate(SCREEN_PATHS.diagnose);
    },
    newContract: () => {
      startNewContract();
      navigate(SCREEN_PATHS.contract);
    },
    // 진단은 결과 화면이 A11 로 다시 불러온다(`/report?id=`)
    openDiagnosisItem: (item: DiagnosisItem) => navigate(reportHref(item.id)),
    // 계약은 계약서 화면의 기록 흐름과 같다: 확인을 마쳤으면 S08, 아니면 S07
    openContractItem: (item: ContractItem) => navigate(contractRecordHref(item)),
    // 저장된 체크리스트가 있으면 체크리스트 화면이 그 기록부터 연다 (SCRUM-282)
    openChecklist: () => navigate(SCREEN_PATHS.guide),
  };
}

/**
 * S09 마이페이지. 헤더 계정 아이콘 메뉴로 들어온다(로그인 필요).
 * 위에서부터 프로필(로그인 수단·기록 수) → 바로 시작(새 진단·계약서 검토) → 기록 묶음(최신 3개씩) → 체크리스트(SCRUM-282)
 * → 더 보기·개인정보 처리 → 계정.
 * 로그아웃·데이터 삭제·회원 탈퇴는 자주 쓰지 않고 되돌릴 수 없어 맨 아래에 작게 두고, 누르면 확인 창을 띄운다.
 * 3개보다 많으면 `전체 보기`로 전체 목록 페이지에 간다 (SCRUM-248).
 * 기록은 서버 목록(A10 진단·A32 계약)이다 (SCRUM-249). 보여 줄 최신 3개만 받고, 건수와 `전체 보기` 여부는
 * 응답의 전체 개수(`total`)로 정한다 (SCRUM-343, lib/record-pages). 진단·계약서를 보관하는 동작은 각 기능 화면이 맡는다.
 */
export function MyReportScreen() {
  const { now, resetAll, openLogin, newDiagnosis, newContract, openDiagnosisItem, openContractItem, openChecklist } =
    useRecordActions();
  const diagnosisRecords = useRecordPages(listDiagnoses, MY_PAGE_FETCH_LIMIT, peekDiagnoses);
  const contractRecords = useRecordPages(listContracts, MY_PAGE_FETCH_LIMIT, peekContracts);
  // 전체가 3개보다 많으면 전체 보기로 간다
  const moreDiagnoses = hasMoreThan(diagnosisRecords, MY_REPORT_PREVIEW_COUNT);
  const moreContracts = hasMoreThan(contractRecords, MY_REPORT_PREVIEW_COUNT);

  return (
    <PageShell appFooter>
      <div className="mx-auto w-full max-w-4xl space-y-5">
        <PageIntro title="마이페이지" description="진단과 계약서 검토 결과는 30일 동안 보관돼요." />

        <MyProfileCard
          diagnosisCount={recordCountLabel(diagnosisRecords)}
          contractCount={recordCountLabel(contractRecords)}
        />

        {/* 자주 하는 일은 위에서 바로 시작한다. 엄지가 닿는 큰 버튼 두 개 */}
        <div className="grid grid-cols-2 gap-2.5">
          <QuickAction
            icon={<Calculator className="size-5" aria-hidden="true" />}
            label="새로 진단하기"
            hint="자리·업종·비용"
            onClick={newDiagnosis}
            primary
          />
          <QuickAction
            icon={<FileText className="size-5" aria-hidden="true" />}
            label="계약서 검토"
            hint="조건·조항 확인"
            onClick={newContract}
          />
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <ReportSection
            id="my-diagnoses"
            icon={<Calculator className="size-5" aria-hidden="true" />}
            title="창업 진단"
            count={recordCountLabel(diagnosisRecords)}
            moreHref={moreDiagnoses ? MY_REPORT_PATHS.diagnoses : undefined}
          >
            <RecordsState
              records={diagnosisRecords}
              context="진단 기록을 불러오지 못했어요."
              empty={
                <EmptyState message="아직 진단한 기록이 없어요." action="창업 진단하러 가기" onAction={newDiagnosis} />
              }
              onRetry={diagnosisRecords.retry}
              onLogin={openLogin}
            >
              <DiagnosisList items={diagnosisRecords.items} now={now} onOpen={openDiagnosisItem} />
            </RecordsState>
          </ReportSection>

          <ReportSection
            id="my-contracts"
            icon={<FileText className="size-5" aria-hidden="true" />}
            title="계약서 검토"
            count={recordCountLabel(contractRecords)}
            moreHref={moreContracts ? MY_REPORT_PATHS.contracts : undefined}
          >
            <RecordsState
              records={contractRecords}
              context="계약서 검토 기록을 불러오지 못했어요."
              empty={
                <EmptyState
                  message="아직 검토한 계약서가 없어요."
                  action="계약서 검토하러 가기"
                  onAction={newContract}
                />
              }
              onRetry={contractRecords.retry}
              onLogin={openLogin}
            >
              <ContractList items={contractRecords.items} now={now} onOpen={openContractItem} />
            </RecordsState>
          </ReportSection>
        </div>

        <MyChecklistCard onOpen={openChecklist} />

        {/* 웹 하단 탭에서 빠진 메뉴와 개인정보 처리. 앱은 ≡ 사이드바에도 있다 */}
        <nav aria-labelledby="my-more" className="space-y-2">
          <h2 id="my-more" className="text-base font-extrabold text-ink-600">
            더 보기
          </h2>
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-border bg-card">
            {/* 설정은 알림처럼 앱에서 바꾸는 항목뿐이라 앱(웹뷰)에서만 보인다. 모양만 다르므로 app: 변형으로 숨겨 첫 화면부터 맞다 */}
            <li className="hidden app:block">
              <Link
                href="/saved/settings"
                className="flex min-h-14 items-center gap-3 px-4 text-[15px] font-bold text-foreground transition-colors hover:bg-secondary"
              >
                <Settings className="size-5 text-ink-400" aria-hidden="true" />
                <span className="flex-1">설정</span>
                <ChevronRight className="size-4 text-ink-300" aria-hidden="true" />
              </Link>
            </li>
            {MORE_NAV_ITEMS.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="flex min-h-14 items-center gap-3 px-4 text-[15px] font-bold text-foreground transition-colors hover:bg-secondary"
                >
                  <NavIcon name={item.icon} className="size-5 text-ink-400" />
                  <span className="flex-1">{item.label}</span>
                  <ChevronRight className="size-4 text-ink-300" aria-hidden="true" />
                </Link>
              </li>
            ))}
            <li>
              {/* 지도·진단·계약서·체크리스트의 첫 방문 사용법 안내를 처음 상태로 되돌린다. 다음에 각 화면에 들어가면 다시 뜬다 */}
              <button
                type="button"
                onClick={() => {
                  try {
                    resetCoach(window.localStorage);
                  } catch {
                    // 저장소를 못 쓰면 지울 기록도 없다
                  }
                  notify.success("사용법 안내를 다시 켰어요", {
                    description: "지도·진단·계약서·체크리스트에 들어가면 안내가 다시 나와요.",
                  });
                }}
                className="flex min-h-14 w-full items-center gap-3 px-4 text-left text-[15px] font-bold text-foreground transition-colors hover:bg-secondary"
              >
                <CircleHelp className="size-5 text-ink-400" aria-hidden="true" />
                <span className="flex-1">사용법 안내 다시 보기</span>
              </button>
            </li>
            <li>
              <details className="group">
                <summary
                  id="privacy"
                  className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 text-[15px] font-bold text-foreground transition-colors hover:bg-secondary [&::-webkit-details-marker]:hidden"
                >
                  <ShieldCheck className="size-5 text-ink-400" aria-hidden="true" />
                  <span className="flex-1">개인정보 처리</span>
                  <ChevronDown
                    className="size-4 text-ink-300 transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <ul className="list-disc space-y-1 pr-4 pb-4 pl-12 text-sm text-ink-600">
                  {PRIVACY_NOTES.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </details>
            </li>
          </ul>
        </nav>

        {/* 내 데이터를 지우면 서버 기록도 지워지므로 목록을 처음부터 다시 받는다 */}
        <MyAccountMenu
          onCleared={() => {
            resetAll();
            diagnosisRecords.reload();
            contractRecords.reload();
          }}
        />
      </div>
    </PageShell>
  );
}

function QuickAction({
  icon,
  label,
  hint,
  onClick,
  primary = false,
}: {
  icon: ReactNode;
  label: string;
  hint: string;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex min-h-20 flex-col justify-between gap-2 rounded-2xl p-4 text-left transition-[background-color,transform] active:scale-[0.98]",
        primary
          ? "bg-primary text-primary-foreground hover:bg-primary-hover"
          : "border border-border bg-card text-foreground hover:border-brand-light",
      )}
    >
      <span className={cn(!primary && "text-primary")}>{icon}</span>
      <span>
        <span className="block text-[15px] leading-tight font-extrabold">{label}</span>
        <span className={cn("block text-xs", primary ? "opacity-80" : "text-ink-500")}>{hint}</span>
      </span>
    </button>
  );
}

/** 전체 목록 위쪽의 돌아가기 */
type AllRecordsBack = { href: string; label: string };
const BACK_TO_MY: AllRecordsBack = { href: MY_REPORT_PATHS.home, label: "마이페이지" };

/**
 * 마이페이지의 창업 진단·계약서 검토 전체 목록 (SCRUM-248). 헤더는 그대로 두고 위에 돌아가는 링크를 둔다.
 * 계약서 탭의 전체 보기(/contract/records)도 같은 화면을 쓰고, 돌아가기만 계약서 검토로 바꾼다
 */
export function MyReportAllScreen({
  kind,
  back = BACK_TO_MY,
}: {
  kind: "diagnoses" | "contracts";
  back?: AllRecordsBack;
}) {
  return kind === "diagnoses" ? <AllDiagnoses back={back} /> : <AllContracts back={back} />;
}

/** 쪽을 옮기면 목록 처음부터 보이게 화면을 올린다 */
function scrollToListTop() {
  document.getElementById("my-all")?.closest("section")?.scrollIntoView({ block: "start", behavior: "smooth" });
}

/**
 * 창업 진단 전체 (A10). ALL_PAGE_SIZE 씩 받아 두고 RECORDS_PER_PAGE 개씩 쪽 번호로 본다.
 * `선택`으로 여러 개를 골라 한 번에 지운다(A39, SCRUM-344). 지워서 쪽이 줄면 마지막 쪽을 보여 준다
 */
function AllDiagnoses({ back }: { back: AllRecordsBack }) {
  const { now, openLogin, newDiagnosis, openDiagnosisItem, forgetDiagnoses } = useRecordActions();
  const records = useRecordPages(listDiagnoses, ALL_PAGE_SIZE, peekDiagnoses);
  const paging = useRecordPagination(records);
  const goToPage = (next: number) => {
    paging.goTo(next);
    scrollToListTop();
  };
  // 지운 진단을 화면 상태가 들고 있으면 비운다. 남기면 다시 진단·계약서 올리기가 지운 진단을 가리킨다
  const bulk = useBulkDelete({
    noun: "진단",
    bulkDelete: bulkDeleteDiagnoses,
    remove: records.remove,
    onDeleted: forgetDiagnoses,
  });
  return (
    <AllRecordsShell
      back={back}
      icon={<Calculator className="size-5" aria-hidden="true" />}
      title="창업 진단 전체"
      count={recordCountLabel(records)}
      action={<SelectToggle state={bulk} hasItems={records.items.length > 0} />}
    >
      <RecordsState
        records={{ items: paging.items, loading: paging.loading, error: records.error }}
        context="진단 기록을 불러오지 못했어요."
        empty={<EmptyState message="아직 진단한 기록이 없어요." action="창업 진단하러 가기" onAction={newDiagnosis} />}
        onRetry={records.retry}
        onLogin={openLogin}
      >
        <DiagnosisList
          items={paging.items}
          now={now}
          onOpen={openDiagnosisItem}
          select={bulk.selecting ? bulk : undefined}
        />
      </RecordsState>
      <RecordPagination page={paging.page} count={paging.count} onChange={goToPage} />
      <BulkDeleteBar state={bulk} onLogin={openLogin} />
    </AllRecordsShell>
  );
}

/** 계약서 검토 전체 (A32). 선택 삭제는 A40 이다 */
function AllContracts({ back }: { back: AllRecordsBack }) {
  const { now, openLogin, newContract, openContractItem } = useRecordActions();
  const records = useRecordPages(listContracts, ALL_PAGE_SIZE, peekContracts);
  const paging = useRecordPagination(records);
  const goToPage = (next: number) => {
    paging.goTo(next);
    scrollToListTop();
  };
  const bulk = useBulkDelete({ noun: "계약서", bulkDelete: bulkDeleteContracts, remove: records.remove });
  return (
    <AllRecordsShell
      back={back}
      icon={<FileText className="size-5" aria-hidden="true" />}
      title="계약서 검토 전체"
      count={recordCountLabel(records)}
      action={<SelectToggle state={bulk} hasItems={records.items.length > 0} />}
    >
      <RecordsState
        records={{ items: paging.items, loading: paging.loading, error: records.error }}
        context="계약서 검토 기록을 불러오지 못했어요."
        empty={
          <EmptyState message="아직 검토한 계약서가 없어요." action="계약서 검토하러 가기" onAction={newContract} />
        }
        onRetry={records.retry}
        onLogin={openLogin}
      >
        <ContractList
          items={paging.items}
          now={now}
          onOpen={openContractItem}
          select={bulk.selecting ? bulk : undefined}
        />
      </RecordsState>
      <RecordPagination page={paging.page} count={paging.count} onChange={goToPage} />
      <BulkDeleteBar state={bulk} onLogin={openLogin} />
    </AllRecordsShell>
  );
}

function AllRecordsShell({
  back,
  icon,
  title,
  count,
  action,
  children,
}: {
  back: AllRecordsBack;
  icon: ReactNode;
  title: string;
  count: string | null;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PageShell appFooter>
      <div className="mx-auto w-full max-w-xl space-y-4">
        <Link
          href={back.href}
          className="-ml-2 inline-flex min-h-11 items-center gap-0.5 rounded-xl px-2 text-sm font-bold text-ink-600 hover:text-primary"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
          {back.label}
        </Link>
        <ReportSection id="my-all" icon={icon} title={title} count={count} action={action}>
          {children}
        </ReportSection>
      </div>
    </PageShell>
  );
}
