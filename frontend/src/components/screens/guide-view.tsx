"use client";

import { Check, ChevronLeft, ChevronRight, ExternalLink, Landmark, RotateCcw, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";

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
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { SPRING_EASE } from "@/components/motion";
import { PageIntro } from "@/components/screens/page-intro";
import { StepProgress } from "@/components/screens/step-progress";
import { isMockMode } from "@/lib/api/mock";
import { CATEGORIES } from "@/lib/categories";
import {
  CATEGORY_AUTO_CONDITIONS,
  CHECKLIST_CONDITIONS,
  NO_CONDITIONS,
  SELECTABLE_REPORT_TYPES,
  buildChecklistGroups,
  effectiveConditions,
  entriesToShow,
  reportTypeFor,
  type ChecklistConditions,
  type ChecklistGroup,
} from "@/lib/checklist/filter";
import items from "@/lib/checklist/items.json";
import { clearChecklistRecord, saveChecklistRecord, type ChecklistRecord } from "@/lib/checklist/progress";
import type { ChecklistConditionKey, ChecklistEntry, ChecklistTagName, ReportType } from "@/lib/checklist/types";
import { validateChecklist } from "@/lib/checklist/validate";
import type { CategoryId } from "@/lib/routes";
import { particleRo } from "@/lib/korean-particle";
import { cn } from "@/lib/utils";

const NONE: readonly ChecklistConditionKey[] = [];

// 항목 파일은 빌드에 들어가는 정적 자료다. 형식이 틀리면 아무 항목도 보이지 않는다(validateChecklist).
const CHECKLIST = entriesToShow(validateChecklist(items).items, { sampleMode: isMockMode() });

type GuideViewProps = {
  /** /guide?category= 로 들어오면 그 업종을 미리 고른다. 저장된 기록이 있으면 기록이 먼저다 */
  initialCategory?: CategoryId | null;
  /** 이 브라우저에 남은 체크리스트 기록. 있으면 그 업종·조건의 체크리스트부터 보여 준다 */
  savedRecord?: ChecklistRecord | null;
  onGoMap: () => void;
  onGoContract: () => void;
  onGoPolicy: () => void;
};

const STEP_LABELS = ["업종", "해당 조건", "체크리스트"] as const;
const STEP_TIPS = [
  "업종과 영업신고 종류에 따라 해야 할 일이 달라져요.",
  "해당하는 조건을 고르면 그 조건 때문에 필요한 일이 체크리스트에 더해져요.",
  "법적 의무부터 챙기세요. 출처를 누르면 공식 원문으로 연결돼요.",
] as const;
const LAST_STEP = STEP_LABELS.length - 1;

const categoryNameOf = (id: CategoryId | null) => CATEGORIES.find((c) => c.id === id)?.name ?? "";

/** 기록에 남은 조건 키 목록 → 조건 선택값 */
function toConditions(keys: readonly ChecklistConditionKey[] = []): ChecklistConditions {
  return { ...NO_CONDITIONS, ...Object.fromEntries(keys.map((key) => [key, true])) };
}

/**
 * S12 체크리스트(메뉴 이름은 팀 합의로 `창업 가이드` → `체크리스트`). 업종(신고 종류) → 조건 → 체크리스트 3단계로 나눈다.
 * 처음 고른 업종·조건과 완료 표시는 이 브라우저에 1업종만 기록하고, 다시 오면 체크리스트부터 보여 준다 (SCRUM-166).
 */
export function GuideView({
  initialCategory = null,
  savedRecord = null,
  onGoMap,
  onGoContract,
  onGoPolicy,
}: GuideViewProps) {
  // 다른 업종에서 넘어왔는데 기록에 체크한 항목이 없으면 지울 것이 없으니 넘겨받은 업종으로 새로 시작한다.
  // 체크한 항목이 있으면 기록을 지키고, 넘겨받은 업종으로 바꿀지 안내만 한다 (SCRUM-246)
  const otherCategory = savedRecord !== null && initialCategory !== null && initialCategory !== savedRecord.category;
  const record = otherCategory && savedRecord.done.length === 0 ? null : savedRecord;
  // 기록이 있으면 체크리스트부터. 업종을 넘겨받았고 그 업종으로 신고 종류가 정해지면 업종 고르기를 건너뛰고 조건부터 고른다.
  // 카페·패스트푸드처럼 신고 종류를 골라야 하면 업종 단계에서 그 업종을 미리 고른 채로 시작한다
  const [step, setStep] = useState(record ? LAST_STEP : initialCategory && reportTypeFor(initialCategory) ? 1 : 0);
  const [groupIndex, setGroupIndex] = useState(0);
  const [category, setCategory] = useState<CategoryId>(record?.category ?? initialCategory ?? "korean");
  const [chosenReportType, setChosenReportType] = useState<ReportType | null>(record?.reportType ?? null);
  const [conditions, setConditions] = useState<ChecklistConditions>(() => toConditions(record?.conditions));
  // 기록에 남은 업종과 그 업종의 완료 표시. 1업종만 기록한다
  const [recordCategory, setRecordCategory] = useState<CategoryId | null>(record?.category ?? null);
  const [doneIds, setDoneIds] = useState<readonly string[]>(record?.done ?? []);
  // 기록과 다른 업종에서 넘어왔을 때 바꿀지 안내할 업종. 닫거나 바꾸면 null
  const [suggestedCategory, setSuggestedCategory] = useState<CategoryId | null>(
    record && otherCategory ? initialCategory : null,
  );
  // 기록이 있는 업종에서 다른 업종을 고르면 바로 바꾸지 않고 확인받는다
  const [pendingCategory, setPendingCategory] = useState<CategoryId | null>(null);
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

  const persist = (nextDone: readonly string[]) => {
    saveChecklistRecord({
      category,
      reportType: fixedReportType ? null : chosenReportType,
      conditions: CHECKLIST_CONDITIONS.map((c) => c.key).filter((key) => conditions[key]),
      done: [...nextDone],
    });
    setRecordCategory(category);
  };
  const updateDone = (nextDone: readonly string[]) => {
    setDoneIds(nextDone);
    persist(nextDone);
  };
  const toggleDone = (id: string, checked: boolean) =>
    updateDone(checked ? [...doneIds.filter((d) => d !== id), id] : doneIds.filter((d) => d !== id));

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
    clearChecklistRecord();
    setRecordCategory(null);
    setDoneIds([]);
    setConditions(NO_CONDITIONS);
    applyCategory(pendingCategory);
    setPendingCategory(null);
    setSuggestedCategory(null);
    // 체크리스트에서 바꿨으면 새 업종의 조건부터 고른다. 신고 종류를 골라야 하는 업종은 업종 단계로
    if (step === LAST_STEP) setStep(reportTypeFor(pendingCategory) ? 1 : 0);
  };

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PageIntro eyebrow="체크리스트" title="외식업 창업 체크리스트" mood={allDone ? "happy" : "default"} />

      {/* 업종·조건은 처음 한 번만 고르므로 단계 표시는 고르는 동안만 보여 준다. 체크리스트에서는 숨긴다 */}
      {step < LAST_STEP && <StepProgress labels={STEP_LABELS} step={step} />}

      {step === LAST_STEP && suggestedCategory && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-2xl border border-brand-200 bg-primary-soft p-4 sm:flex-row sm:items-center"
        >
          <p className="flex-1 text-sm text-ink-700">
            <b className="text-foreground">{categoryNameOf(suggestedCategory)}</b> 진단에서 오셨어요. 체크리스트는{" "}
            <b className="text-foreground">{categoryName}</b>
            {particleRo(categoryName)} 기록 중이에요.
          </p>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={() => setSuggestedCategory(null)}
              className="min-h-11 rounded-xl border border-input bg-card px-3 text-sm font-bold text-ink-600"
            >
              닫기
            </button>
            <button
              type="button"
              onClick={() => chooseCategory(suggestedCategory)}
              className="min-h-11 flex-1 rounded-xl bg-primary px-3 text-sm font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover sm:flex-none"
            >
              {categoryNameOf(suggestedCategory)}
              {particleRo(categoryNameOf(suggestedCategory))} 바꾸기
            </button>
          </div>
        </div>
      )}

      <section className="rounded-3xl border border-border bg-card p-5 shadow-sm">
        <div
          key={step}
          className="space-y-4 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4 motion-safe:duration-300"
        >
          <div className="flex items-center justify-between gap-2">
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

          {step === 0 && (
            <>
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
            </>
          )}

          {step === 1 && (
            <div className="flex flex-wrap gap-2">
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
                  onReset={() => updateDone([])}
                  onSelectGroup={goGroup}
                />
              )}

              {group && (
                <ul
                  key={group.phase}
                  className="space-y-2 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300"
                >
                  {group.items.map(({ entry, matchedConditions }) => (
                    <ChecklistRow
                      key={entry.id}
                      entry={entry}
                      matchedConditions={matchedConditions}
                      checked={!!done[entry.id]}
                      onToggle={(checked) => toggleDone(entry.id, checked)}
                      onGo={entry.action === "map" ? onGoMap : onGoContract}
                    />
                  ))}
                </ul>
              )}

              {group && !isLastGroup && (
                <button
                  type="button"
                  onClick={() => goGroup(safeGroupIndex + 1)}
                  className="flex min-h-11 w-full items-center justify-center gap-1 rounded-2xl border border-input bg-card text-sm font-bold text-primary hover:border-brand-light"
                >
                  다음 시기: {groups[safeGroupIndex + 1]?.phase}
                  <ChevronRight className="size-4" aria-hidden="true" />
                </button>
              )}

              <p className="flex items-start gap-2 rounded-2xl bg-secondary p-3 text-xs text-ink-500">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                면적·층·지역에 따라 절차와 기준이 달라요. 모두 체크해도 영업 가능을 보장하지 않으니 영업신고 전에 구청
                위생과에 확인하세요.
              </p>
            </>
          )}
        </div>

        <div className="mt-6 flex gap-2">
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
              className="flex min-h-12 flex-1 items-center justify-center gap-1 rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {step === 1 ? "체크리스트 보기" : canGoNext ? "다음" : "신고 종류를 골라 주세요"}
              {canGoNext && <ChevronRight className="size-5" aria-hidden="true" />}
            </button>
          )}
          {/* 체크리스트 단계에서는 이전 버튼 반대편(오른쪽)에서 처음 단계로 돌아간다 */}
          {step === LAST_STEP && (
            <button
              type="button"
              onClick={() => goStep(0)}
              className="ml-auto flex min-h-12 items-center justify-center rounded-2xl border border-brand-200 bg-primary-soft px-4 font-bold text-primary transition-colors hover:border-brand-light"
            >
              업종·조건 바꾸기
            </button>
          )}
        </div>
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

      {/* 기록이 있는 업종에서 다른 업종을 고르면 기록이 지워진다고 먼저 묻는다 */}
      <AlertDialog open={pendingCategory !== null} onOpenChange={(open) => !open && setPendingCategory(null)}>
        {/* 앱(휴대폰) 폭에서는 작게, 넓은 화면(sm 이상)은 공통 모달 크기 그대로 */}
        <AlertDialogContent className="max-w-80 gap-3 p-5 sm:max-w-md sm:gap-4 sm:p-6">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-base font-extrabold text-foreground sm:text-lg">
              {categoryNameOf(pendingCategory)}
              {particleRo(categoryNameOf(pendingCategory))} 바꿀까요?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-[13px] text-ink-600 sm:text-sm">
              체크리스트는 한 업종만 기록해요. 바꾸면 {categoryNameOf(recordCategory)}에서 체크한 기록이 지워지고
              처음부터 다시 시작해요.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-row">
            <AlertDialogCancel className="h-11 flex-1 rounded-xl text-sm font-bold sm:flex-none">
              그대로 두기
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              className="h-11 flex-1 rounded-xl text-sm font-bold sm:flex-none"
              onClick={confirmCategoryChange}
            >
              바꾸고 새로 시작
            </AlertDialogAction>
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
  return (
    <>
      <div className="space-y-2 rounded-2xl bg-secondary p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="font-bold text-foreground tabular-nums" aria-live="polite">
            전체 {doneCount} / {total} 완료
            <span className="ml-1.5 text-sm text-primary">{donePct}%</span>
          </p>
          {doneCount > 0 && (
            <button
              type="button"
              onClick={onReset}
              className="flex min-h-11 items-center gap-1 text-sm font-bold text-ink-500 hover:text-primary"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              체크 지우기
            </button>
          )}
        </div>
        <div className="h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div
            className="h-full rounded-full bg-primary"
            style={{ width: `${donePct}%`, transition: `width 600ms ${SPRING_EASE}` }}
          />
        </div>
      </div>

      {/* 글자 길이만큼만 차지하고, 375px에서도 줄바꿈 없이 한 줄에 둔다 */}
      <div className="flex gap-1" role="group" aria-label="체크리스트 시기">
        {groups.map((g, index) => {
          const groupDone = g.items.filter(({ entry }) => done[entry.id]).length;
          const complete = groupDone === g.items.length;
          const active = index === activeIndex;
          return (
            <button
              type="button"
              key={g.phase}
              aria-pressed={active}
              onClick={() => onSelectGroup(index)}
              className={cn(
                "flex min-h-11 items-center justify-center gap-0.5 rounded-full border px-2.5 text-sm font-bold whitespace-nowrap transition-colors",
                active
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-input bg-card text-ink-600 hover:border-brand-light",
              )}
            >
              {g.phase}
              <span
                className={cn("flex items-center gap-0.5 text-xs tabular-nums", active ? "opacity-80" : "text-ink-400")}
              >
                {complete && <Check className="size-3 shrink-0" strokeWidth={3} aria-hidden="true" />}
                {groupDone}/{g.items.length}
              </span>
            </button>
          );
        })}
      </div>
    </>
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
}: {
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
                onClick={onGo}
                className="min-h-11 rounded-xl border border-input bg-card px-3 text-sm font-bold text-primary hover:border-brand-light"
              >
                {ACTION_LABEL[entry.action]}
              </button>
            )}
            {entry.link && (
              <a
                href={entry.link.url}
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
