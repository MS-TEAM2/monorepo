"use client";

import {
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Landmark,
  RefreshCw,
  RotateCcw,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";

import { Celebration } from "@/components/feedback/celebration";
import { notify } from "@/components/feedback/toast";
import { SampleDataNotice } from "@/components/feedback/sample-data";
import { MascotTip } from "@/components/mascot";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogIcon,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { PhaseTrack, ProgressRing } from "@/components/screens/checklist-progress";
import { PageIntro } from "@/components/screens/page-intro";
import { StickyActions } from "@/components/screens/sticky-actions";
import { StepProgress } from "@/components/screens/step-progress";
import { CATEGORIES } from "@/lib/categories";
import {
  CATEGORY_AUTO_CONDITIONS,
  CHECKLIST_CONDITIONS,
  NO_CONDITIONS,
  SELECTABLE_REPORT_TYPES,
  buildChecklistGroups,
  effectiveConditions,
  reportTypeFor,
  type ChecklistConditions,
  type ChecklistGroup,
} from "@/lib/checklist/filter";
import { ApiError } from "@/lib/api/errors";
import { checklistSync } from "@/lib/checklist/account";
import { resolveChecklistEntry, type ChecklistRecord } from "@/lib/checklist/progress";
import { VISIBLE_CHECKLIST, conditionsFromKeys } from "@/lib/checklist/summary";
import type { ChecklistConditionKey, ChecklistEntry, ChecklistTagName, ReportType } from "@/lib/checklist/types";
import type { CategoryId } from "@/lib/routes";
import { particleRo } from "@/lib/korean-particle";
import { cn } from "@/lib/utils";

const NONE: readonly ChecklistConditionKey[] = [];

// 항목은 마이페이지 카드와 같은 것을 센다(lib/checklist/summary.ts)
const CHECKLIST = VISIBLE_CHECKLIST;

/**
 * 둘러보기(예시로 따라 하기, components/coach/coach-demo.tsx)가 진행 중이면 출처·바로가기 링크와 이동 버튼을 눌러도
 * 화면을 떠나지 않게 막는다. 예시 화면에서 다른 사이트나 화면으로 넘어가면 둘러보기가 끊긴다.
 */
function blockDuringDemo(event: MouseEvent): boolean {
  if (!document.documentElement.hasAttribute("data-coach-demo")) return false;
  event.preventDefault();
  return true;
}

type GuideViewProps = {
  /** /guide?category= 로 들어오면 그 업종을 미리 고른다. 저장된 기록이 있으면 기록이 먼저다 */
  initialCategory?: CategoryId | null;
  /** 체크리스트 기록(로그인하면 계정 기록, 아니면 이 브라우저 기록). 있으면 그 업종·조건의 체크리스트부터 보여 준다 */
  savedRecord?: ChecklistRecord | null;
  onGoMap: () => void;
  onGoContract: () => void;
  onGoPolicy: () => void;
};

/** 고르는 단계. 체크리스트는 고른 뒤 도착하는 화면이라 단계 표시에 넣지 않는다 (SCRUM-246) */
const SETUP_LABELS = ["업종", "해당 조건"] as const;
const STEP_TIPS = [
  "업종과 영업신고 종류에 따라 해야 할 일이 달라져요.",
  "해당하는 조건을 고르면 그 조건 때문에 필요한 일이 체크리스트에 더해져요.",
  "법적 의무부터 챙기세요. 출처를 누르면 공식 원문으로 연결돼요.",
] as const;
/** 체크리스트 화면. 고르는 단계 다음이다 */
const LAST_STEP = SETUP_LABELS.length;

const categoryNameOf = (id: CategoryId | null) => CATEGORIES.find((c) => c.id === id)?.name ?? "";

/**
 * S12 체크리스트(메뉴 이름은 팀 합의로 `창업 가이드` → `체크리스트`). 업종(신고 종류) → 조건 → 체크리스트 3단계로 나눈다.
 * 처음 고른 업종·조건과 완료 표시는 1업종만 기록하고, 다시 오면 체크리스트부터 보여 준다 (SCRUM-166).
 * 로그인 전에는 이 브라우저에, 로그인하면 계정에도 저장한다 (SCRUM-277, lib/checklist/account.ts).
 */
export function GuideView({
  initialCategory = null,
  savedRecord = null,
  onGoMap,
  onGoContract,
  onGoPolicy,
}: GuideViewProps) {
  // 기록과 다른 업종에서 넘어오면: 체크한 항목이 없으면 넘겨받은 업종으로 새로 시작하고,
  // 있으면 기록을 지킨 채 넘겨받은 업종으로 바꿀지 모달로 묻는다 (SCRUM-246)
  const entry = resolveChecklistEntry(savedRecord, initialCategory);
  const record = entry.record;
  // 기록이 있으면 체크리스트부터. 업종을 넘겨받았고 그 업종으로 신고 종류가 정해지면 업종 고르기를 건너뛰고 조건부터 고른다.
  // 카페·패스트푸드처럼 신고 종류를 골라야 하면 업종 단계에서 그 업종을 미리 고른 채로 시작한다
  const [step, setStep] = useState(record ? LAST_STEP : initialCategory && reportTypeFor(initialCategory) ? 1 : 0);
  const [groupIndex, setGroupIndex] = useState(0);
  const [category, setCategory] = useState<CategoryId>(record?.category ?? initialCategory ?? "korean");
  const [chosenReportType, setChosenReportType] = useState<ReportType | null>(record?.reportType ?? null);
  const [conditions, setConditions] = useState<ChecklistConditions>(() => conditionsFromKeys(record?.conditions));
  // 기록에 남은 업종과 그 업종의 완료 표시. 1업종만 기록한다
  const [recordCategory, setRecordCategory] = useState<CategoryId | null>(record?.category ?? null);
  const [doneIds, setDoneIds] = useState<readonly string[]>(record?.done ?? []);
  // 모두 체크했을 때의 축하를 이미 보여 줬는지(기록에 남긴다). 풀었다 다시 체크해도 한 번만, 초기화하면 다시 보여 준다
  const [celebrated, setCelebrated] = useState(record?.celebrated ?? false);
  const [celebrating, setCelebrating] = useState(false);
  // 기록이 있는 업종에서 다른 업종을 고르면 바로 바꾸지 않고 확인받는다
  const [pendingCategory, setPendingCategory] = useState<CategoryId | null>(entry.suggested);
  // 다른 업종의 진단에서 넘어와 모달을 띄웠는지. 모달 문구가 달라진다
  const [fromLink, setFromLink] = useState(entry.suggested !== null);
  const done = useMemo(() => Object.fromEntries(doneIds.map((id) => [id, true])), [doneIds]);

  const fixedReportType = reportTypeFor(category);
  const reportType = fixedReportType ?? chosenReportType;
  const autoConditions = CATEGORY_AUTO_CONDITIONS[category] ?? NONE;
  const effective = useMemo(() => effectiveConditions(category, conditions), [category, conditions]);
  const groups = useMemo(
    () => (reportType ? buildChecklistGroups(CHECKLIST.entries, reportType, effective) : []),
    [reportType, effective],
  );
  const categoryName = CATEGORIES.find((c) => c.id === category)?.name ?? "";

  const allItems = groups.flatMap((g) => g.items);
  const doneCount = allItems.filter(({ entry }) => done[entry.id]).length;
  const donePct = allItems.length ? Math.round((doneCount / allItems.length) * 100) : 0;
  const allDone = allItems.length > 0 && doneCount === allItems.length;
  const safeGroupIndex = Math.min(groupIndex, Math.max(0, groups.length - 1));
  const group = groups[safeGroupIndex];
  const isLastGroup = safeGroupIndex >= groups.length - 1;
  const canGoNext = step !== 0 || reportType !== null;

  // 계정 저장이 실패하면 한 번 알린다. 화면을 떠날 때 모아 둔 저장을 바로 보낸다 (SCRUM-277)
  // 탭을 닫거나 새로고침·앱 전환으로 숨겨질 때는 화면이 내려가는 처리가 돌지 않을 수 있어 keepalive 로 보낸다 (SCRUM-287)
  useEffect(() => {
    const off = checklistSync.onError((error) => {
      // 로그인이 끝나 저장하지 못한 경우. 로그인이 끝나면 이 기기 기록도 지우므로(SCRUM-288) 다시 저장된다고 하지 않는다
      if (error instanceof ApiError && error.kind === "unauthorized") {
        notify.error("로그인이 끝나 마지막 체크를 계정에 저장하지 못했어요", {
          description: "다시 로그인하면 계정에 저장된 체크리스트를 보여 줘요.",
        });
        return;
      }
      notify.error("체크리스트를 계정에 저장하지 못했어요", {
        description: "이 기기에는 저장됐어요. 다음에 체크하거나 다시 열면 계정에 저장해요.",
      });
    });
    const sendNow = () => void checklistSync.flush({ keepalive: true });
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") sendNow();
    };
    window.addEventListener("pagehide", sendNow);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      off();
      window.removeEventListener("pagehide", sendNow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      void checklistSync.flush();
    };
  }, []);

  const persist = (nextDone: readonly string[], nextCelebrated = celebrated) => {
    checklistSync.save({
      category,
      reportType: fixedReportType ? null : chosenReportType,
      conditions: CHECKLIST_CONDITIONS.map((c) => c.key).filter((key) => conditions[key]),
      done: [...nextDone],
      ...(nextCelebrated && { celebrated: true }),
    });
    setRecordCategory(category);
  };
  const updateDone = (nextDone: readonly string[], nextCelebrated = celebrated) => {
    setDoneIds(nextDone);
    persist(nextDone, nextCelebrated);
  };
  const toggleDone = (id: string, checked: boolean) => {
    const nextDone = checked ? [...doneIds.filter((d) => d !== id), id] : doneIds.filter((d) => d !== id);
    // 이번 체크로 처음 모두 끝냈으면 축하한다. 한 번 보여 주면 기록에 남겨 다시 띄우지 않는다
    const finished = checked && allItems.length > 0 && allItems.every(({ entry }) => nextDone.includes(entry.id));
    if (finished && !celebrated) {
      setCelebrated(true);
      setCelebrating(true);
      updateDone(nextDone, true);
      return;
    }
    updateDone(nextDone);
  };
  /** 체크를 모두 지운다. 축하도 처음부터 다시 받을 수 있다 */
  const resetDone = () => {
    setCelebrated(false);
    updateDone([], false);
  };

  const closeCelebration = useCallback(() => setCelebrating(false), []);

  const goStep = (next: number) => {
    setStep(next);
    if (next === LAST_STEP) {
      setGroupIndex(0);
      // 체크리스트까지 오면 고른 업종·조건을 기록한다. 나갔다 와도 여기서 이어진다
      persist(doneIds);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const goGroup = (next: number) => {
    setGroupIndex(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const applyCategory = (next: CategoryId) => {
    setCategory(next);
    setChosenReportType(null);
  };
  const chooseCategory = (next: CategoryId) => {
    setPendingCategory(null);
    // 다른 업종의 완료 표시가 남아 있으면 지워진다는 것을 먼저 알린다
    if (recordCategory && next !== recordCategory && doneIds.length > 0) {
      setPendingCategory(next);
      return;
    }
    applyCategory(next);
  };
  const confirmCategoryChange = () => {
    if (!pendingCategory) return;
    checklistSync.clear();
    setRecordCategory(null);
    setDoneIds([]);
    setCelebrated(false);
    setConditions(NO_CONDITIONS);
    applyCategory(pendingCategory);
    setPendingCategory(null);
    setFromLink(false);
    // 체크리스트에서 바꿨으면 새 업종의 조건부터 고른다. 신고 종류를 골라야 하는 업종은 업종 단계로
    if (step === LAST_STEP) setStep(reportTypeFor(pendingCategory) ? 1 : 0);
  };

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PageIntro eyebrow="체크리스트" title="외식업 창업 체크리스트" mood={allDone ? "happy" : "default"} />

      {/* 업종·조건은 처음 한 번만 고르므로 단계 표시는 고르는 동안만 보여 준다. 체크리스트에서는 숨긴다 */}
      {step < LAST_STEP && <StepProgress labels={SETUP_LABELS} step={step} />}

      <section className="rounded-3xl border border-border bg-card p-5 shadow-sm">
        <div
          key={step}
          className="space-y-4 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4 motion-safe:duration-300"
        >
          <div
            data-coach={step === LAST_STEP ? "guide-heading" : undefined}
            className="flex items-center justify-between gap-2"
          >
            <h2 className="text-lg font-extrabold text-foreground">
              {step === 0 && "어떤 업종으로 열 계획인가요?"}
              {step === 1 && "해당하는 조건을 골라 주세요"}
              {step === LAST_STEP && `${categoryName} 체크리스트`}
            </h2>
            {step === LAST_STEP && reportType && (
              <span className="shrink-0 rounded-full bg-secondary px-2.5 py-1 text-xs font-bold text-ink-600">
                {reportType}
              </span>
            )}
          </div>

          {step === LAST_STEP && allDone ? (
            <MascotTip mood="happy">
              모두 체크했어요! 그래도 영업 가능을 보장하지는 않으니 관할 구청에 한 번 확인해 주세요.
            </MascotTip>
          ) : (
            <MascotTip>{STEP_TIPS[step]}</MascotTip>
          )}

          {/* 체크리스트에서는 말풍선 아래 줄 오른쪽에 업종·조건 바꾸기를 둔다. 자주 쓰지 않아 흐린 작은 글자지만
              누를 수 있게 보이도록 아이콘과 밑줄을 단다. 아래에 따라다니는 다음 시기 버튼과 떨어져 잘못 누르지 않는다 */}
          {step === LAST_STEP && (
            <div className="-mt-3 flex justify-end">
              <button
                type="button"
                onClick={() => goStep(0)}
                className="group -mr-2 inline-flex min-h-11 items-center gap-1 rounded-xl px-2 text-sm font-semibold text-ink-400 transition-colors hover:text-primary"
              >
                <Undo2 className="size-3.5" aria-hidden="true" />
                <span className="underline decoration-ink-300 underline-offset-4 group-hover:decoration-primary">
                  업종·조건 바꾸기
                </span>
              </button>
            </div>
          )}

          {step === 0 && (
            // 업종 고르기. 카페·패스트푸드는 아래 신고 종류까지 한 덩어리로 짚는다
            <div data-coach="guide-choice" className="space-y-4">
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="업종">
                {CATEGORIES.map((c) => (
                  <ChoiceButton
                    key={c.id}
                    label={c.name}
                    sublabel={reportTypeFor(c.id) ?? "신고 종류 선택"}
                    selected={c.id === category}
                    onSelect={() => chooseCategory(c.id)}
                  />
                ))}
              </div>

              <div className="space-y-2 rounded-2xl bg-secondary p-4">
                {fixedReportType ? (
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-bold text-ink-600">영업신고 종류</p>
                    <p className="rounded-full bg-primary px-3.5 py-1.5 text-base font-extrabold text-primary-foreground">
                      {fixedReportType}
                    </p>
                  </div>
                ) : (
                  <>
                    <p id="report-type-label" className="text-sm font-bold text-foreground">
                      영업신고 종류를 골라 주세요
                    </p>
                    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-labelledby="report-type-label">
                      {SELECTABLE_REPORT_TYPES.map((type) => (
                        <ChoiceButton
                          key={type}
                          label={type}
                          selected={type === chosenReportType}
                          onSelect={() => setChosenReportType(type)}
                        />
                      ))}
                    </div>
                    <p className="text-xs text-ink-500">어떤 신고를 할지 모르면 관할 구청 위생과에 확인하세요.</p>
                  </>
                )}
              </div>
            </div>
          )}

          {step === 1 && (
            <div data-coach="guide-choice" className="flex flex-wrap gap-2">
              {CHECKLIST_CONDITIONS.map((c) => {
                const locked = autoConditions.includes(c.key);
                const checked = effective[c.key];
                return (
                  <label
                    key={c.key}
                    className={cn(
                      "inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 py-2 text-sm font-bold transition-colors select-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                      locked ? "cursor-default" : "cursor-pointer",
                      checked ? "border-brand-light bg-primary-soft text-primary" : "border-input bg-card text-ink-600",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={locked}
                      onChange={(e) => setConditions((prev) => ({ ...prev, [c.key]: e.target.checked }))}
                      className="sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex size-4 items-center justify-center rounded-full border",
                        checked ? "border-primary bg-primary text-primary-foreground" : "border-line-strong",
                      )}
                    >
                      {checked && <Check className="size-3" strokeWidth={3} />}
                    </span>
                    {c.label}
                    {locked && <span className="text-xs font-medium text-ink-400">· 이 업종에 포함</span>}
                  </label>
                );
              })}
            </div>
          )}

          {step === LAST_STEP && (
            <>
              {CHECKLIST.sample && (
                <SampleDataNotice>
                  공식 원문 대조 전의 예시 항목이에요. 대조를 마친 항목만 실제 서비스에 공개돼요.
                </SampleDataNotice>
              )}

              {groups.length === 0 ? (
                <p className="rounded-2xl bg-secondary p-4 text-sm text-ink-600">
                  공식 원문과 대조를 마친 항목을 준비하고 있어요. 지금은 관할 구청 위생과에 필요한 절차를 확인해 주세요.
                </p>
              ) : (
                <ChecklistProgress
                  groups={groups}
                  done={done}
                  doneCount={doneCount}
                  total={allItems.length}
                  donePct={donePct}
                  activeIndex={safeGroupIndex}
                  onReset={resetDone}
                  onSelectGroup={goGroup}
                />
              )}

              {group && (
                <ul
                  key={group.phase}
                  className="space-y-2 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300"
                >
                  {group.items.map(({ entry, matchedConditions }, rowIndex) => (
                    <ChecklistRow
                      key={entry.id}
                      coach={rowIndex === 0 ? "guide-item" : undefined}
                      entry={entry}
                      matchedConditions={matchedConditions}
                      checked={!!done[entry.id]}
                      onToggle={(checked) => toggleDone(entry.id, checked)}
                      onGo={entry.action === "map" ? onGoMap : onGoContract}
                    />
                  ))}
                </ul>
              )}

              <p className="flex items-start gap-2 rounded-2xl bg-secondary p-3 text-xs text-ink-500">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                면적·층·지역에 따라 절차와 기준이 달라요. 모두 체크해도 영업 가능을 보장하지 않으니 영업신고 전에 구청
                위생과에 확인하세요.
              </p>
            </>
          )}
        </div>

        <StickyActions className="mt-1 flex gap-2">
          {step > 0 && (
            <button
              type="button"
              onClick={() => goStep(step - 1)}
              className="flex min-h-12 items-center justify-center gap-1 rounded-2xl border border-input bg-card px-4 font-bold text-ink-600"
            >
              <ChevronLeft className="size-5" aria-hidden="true" />
              이전
            </button>
          )}
          {step < LAST_STEP && (
            <button
              type="button"
              onClick={() => goStep(step + 1)}
              disabled={!canGoNext}
              data-coach="guide-next"
              className="flex min-h-12 flex-1 items-center justify-center gap-1 rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {step === 1 ? "체크리스트 보기" : canGoNext ? "다음" : "신고 종류를 골라 주세요"}
              {canGoNext && <ChevronRight className="size-5" aria-hidden="true" />}
            </button>
          )}
          {/* 체크리스트 단계에서는 다음 시기로 넘기는 버튼이 화면 아래에 따라다닌다. 마지막 시기면 없다 */}
          {step === LAST_STEP && group && !isLastGroup && (
            <button
              type="button"
              onClick={() => goGroup(safeGroupIndex + 1)}
              className="flex min-h-12 min-w-0 flex-1 items-center justify-center gap-1 rounded-2xl bg-primary px-3 font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              <span className="truncate">다음 시기: {groups[safeGroupIndex + 1]?.phase}</span>
              <ChevronRight className="size-5 shrink-0" aria-hidden="true" />
            </button>
          )}
        </StickyActions>
      </section>

      {step === LAST_STEP && (
        <section className="rounded-3xl border border-brand-200 bg-primary-soft p-5">
          <h2 className="font-extrabold text-foreground">창업 자금이 필요하다면</h2>
          <p className="mt-1 text-sm text-ink-600">
            외식업 예비 창업자가 신청할 수 있는 자금, 보증, 교육, 컨설팅을 모아 뒀어요.
          </p>
          <button
            type="button"
            onClick={onGoPolicy}
            className="mt-4 flex min-h-12 w-full items-center justify-center gap-1.5 rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            <Landmark className="size-4" aria-hidden="true" />
            지원정책 보기
          </button>
        </section>
      )}

      <Celebration
        open={celebrating}
        title="체크리스트를 모두 끝냈어요!"
        description={`${categoryName} 창업 준비, 정말 수고했어요. 영업신고 전에 관할 구청에 한 번만 더 확인하면 돼요.`}
        onClose={closeCelebration}
      />

      {/* 기록이 있는 업종에서 다른 업종을 고르면 기록이 지워진다고 먼저 묻는다 */}
      <AlertDialog
        open={pendingCategory !== null}
        onOpenChange={(open) => {
          if (open) return;
          setPendingCategory(null);
          setFromLink(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogIcon tone="warning">
              <RefreshCw />
            </AlertDialogIcon>
            <AlertDialogTitle>
              {categoryNameOf(pendingCategory)}
              {particleRo(categoryNameOf(pendingCategory))} 바꿀까요?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {fromLink &&
                `${categoryNameOf(pendingCategory)} 진단에서 오셨어요. 지금 체크리스트는 ${categoryNameOf(recordCategory)}${particleRo(categoryNameOf(recordCategory))} 기록 중이에요. `}
              체크리스트는 한 업종만 기록해요. 바꾸면 {categoryNameOf(recordCategory)}에서 체크한 기록이 지워지고
              처음부터 다시 시작해요.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {fromLink ? `${categoryNameOf(recordCategory)} 그대로 보기` : "그대로 두기"}
            </AlertDialogCancel>
            <AlertDialogAction onClick={confirmCategoryChange}>바꾸고 새로 시작</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** 하나만 고르는 버튼. 고른 버튼은 색과 함께 체크 표시로도 구분한다(색만으로 구분하지 않음). */
function ChoiceButton({
  label,
  sublabel,
  selected,
  onSelect,
}: {
  label: string;
  sublabel?: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "relative flex min-h-12 flex-col items-center justify-center rounded-2xl border px-2 py-2 text-sm font-bold transition-colors",
        selected
          ? "border-brand-light bg-primary-soft text-primary"
          : "border-border bg-card text-foreground hover:border-brand-300",
      )}
    >
      {selected && (
        <span
          aria-hidden="true"
          className="absolute top-1.5 right-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"
        >
          <Check className="size-3" strokeWidth={3} />
        </span>
      )}
      {label}
      {sublabel && (
        <span className={cn("mt-0.5 text-xs font-medium", selected ? "text-primary" : "text-ink-500")}>{sublabel}</span>
      )}
    </button>
  );
}

/**
 * 체크리스트 진행 (SCRUM-282). 마이페이지 카드와 같은 그라데이션 링·시기별 막대를 쓴다.
 * 시기 막대를 누르면 그 시기의 항목을 본다.
 */
function ChecklistProgress({
  groups,
  done,
  doneCount,
  total,
  donePct,
  activeIndex,
  onReset,
  onSelectGroup,
}: {
  groups: ChecklistGroup[];
  done: Record<string, boolean>;
  doneCount: number;
  total: number;
  donePct: number;
  activeIndex: number;
  onReset: () => void;
  onSelectGroup: (index: number) => void;
}) {
  const phases = groups.map((g) => ({
    phase: g.phase,
    done: g.items.filter(({ entry }) => done[entry.id]).length,
    total: g.items.length,
  }));
  const complete = total > 0 && doneCount === total;
  const next = groups.flatMap((g) => g.items).find(({ entry }) => !done[entry.id])?.entry.title;
  return (
    <div data-coach="guide-progress" className="space-y-3 rounded-2xl bg-secondary p-4">
      <div className="flex items-center gap-4">
        <ProgressRing percent={donePct} complete={complete} />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-primary">전체 진행</p>
          <p className="text-lg font-extrabold text-foreground tabular-nums" aria-live="polite">
            {doneCount}/{total}개 완료
          </p>
          <p className="truncate text-xs text-ink-500">
            {complete ? "모두 챙겼어요" : next ? `다음 할 일 · ${next}` : ""}
          </p>
        </div>
        {doneCount > 0 && (
          <button
            type="button"
            onClick={onReset}
            className="-mr-1 flex min-h-11 shrink-0 items-center gap-1 rounded-xl px-1 text-xs font-bold text-ink-500 hover:text-primary"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            체크 지우기
          </button>
        )}
      </div>
      <PhaseTrack phases={phases} activeIndex={activeIndex} onSelect={onSelectGroup} />
    </div>
  );
}

const TAG_STYLE: Record<ChecklistTagName, string> = {
  "법적 의무": "bg-destructive-soft text-destructive-700",
  조건부: "bg-warning-soft text-warning-700",
  권장: "bg-primary-soft text-primary",
};

const ACTION_LABEL = { map: "상권 지도 보기", contract: "계약서 검토하기" } as const;

function ChecklistRow({
  entry,
  matchedConditions,
  checked,
  onToggle,
  onGo,
  coach,
}: {
  /** 사용법 안내(components/coach)가 짚을 항목이면 그 이름 */
  coach?: string;
  entry: ChecklistEntry;
  matchedConditions: ChecklistConditionKey[];
  checked: boolean;
  onToggle: (checked: boolean) => void;
  onGo: () => void;
}) {
  const id = `guide-${entry.id}`;
  const reasons = CHECKLIST_CONDITIONS.filter((c) => matchedConditions.includes(c.key)).map((c) => c.label);
  return (
    <li
      data-coach={coach}
      className={cn(
        "rounded-2xl border p-3.5 transition-colors",
        checked ? "border-success-line bg-success-soft" : "border-border bg-card",
      )}
    >
      <div className="flex items-start gap-3">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onToggle(e.target.checked)}
          className="peer sr-only"
        />
        <label
          htmlFor={id}
          aria-hidden="true"
          className="-m-2.5 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-ring"
        >
          <span
            className={cn(
              "flex size-6 items-center justify-center rounded-full border-2 transition-all duration-200",
              checked ? "scale-100 border-success-500 bg-success-500 text-white" : "border-line-strong bg-card",
            )}
          >
            <Check
              className={cn("size-3.5 transition-transform duration-200", checked ? "scale-100" : "scale-0")}
              strokeWidth={3}
            />
          </span>
        </label>
        <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer space-y-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                "font-bold text-foreground transition-colors",
                checked && "text-ink-500 line-through decoration-success-500",
              )}
            >
              {entry.title}
            </span>
            <span className={cn("rounded-md px-1.5 py-0.5 text-xs font-bold", TAG_STYLE[entry.tag])}>{entry.tag}</span>
          </span>
          <span className="block text-sm leading-relaxed text-ink-500">{entry.description}</span>
          <span className="block text-xs text-ink-600">
            <span className="font-bold">적용 조건</span> {entry.condition.text}
          </span>
          {reasons.length > 0 && (
            <span className="block text-xs font-bold text-success-700">
              &lsquo;{reasons.join("’, ‘")}&rsquo; 때문에 추가됐어요
            </span>
          )}
        </label>
      </div>

      <div className="mt-2 space-y-2 pl-9">
        {entry.jurisdictionCheck && (
          <p className="flex items-start gap-1.5 text-xs text-warning-700">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            면적·층·지역에 따라 달라요. 관할 기관에 확인하세요.
          </p>
        )}
        <p className="text-xs text-ink-500">
          출처{" "}
          <a
            href={entry.source.url}
            onClick={blockDuringDemo}
            target="_blank"
            rel="noopener noreferrer"
            className="font-bold text-ink-700 underline underline-offset-2"
          >
            {entry.source.name}
            <span className="sr-only">(새 창)</span>
          </a>{" "}
          · 확인일 <time dateTime={entry.checkedAt}>{entry.checkedAt}</time>
        </p>
        {(entry.action || entry.link) && (
          <div className="flex flex-wrap items-center gap-2">
            {entry.action && (
              <button
                type="button"
                onClick={(event) => {
                  if (!blockDuringDemo(event)) onGo();
                }}
                className="min-h-11 rounded-xl border border-input bg-card px-3 text-sm font-bold text-primary hover:border-brand-light"
              >
                {ACTION_LABEL[entry.action]}
              </button>
            )}
            {entry.link && (
              <a
                href={entry.link.url}
                onClick={blockDuringDemo}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-input bg-card px-3 text-sm font-bold text-ink-700 hover:border-brand-light"
              >
                {entry.link.label} 바로가기
                <ExternalLink className="size-3.5" aria-hidden="true" />
                <span className="sr-only">(새 창)</span>
              </a>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
