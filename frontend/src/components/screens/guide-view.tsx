"use client";

import {
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Landmark,
  RefreshCw,
  RotateCcw,
  Sparkles,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { AnimatePresence, useAnimate, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { FloatingPhaseTrack, PhaseTrack, ProgressRing } from "@/components/screens/checklist-progress";
import {
  PhaseStamp,
  RingPop,
  SPARKLE_ARRIVE_MS,
  SPARKLE_DONE_MS,
  STAMP_IMPACT_S,
  SparkleLayer,
  centerOf,
  type Point,
  type SparkleBurst,
} from "@/components/screens/checklist-sparkle";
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
import { blockDuringDemo, isDemoRunning } from "@/lib/coach-demo";
import { checklistSync } from "@/lib/checklist/account";
import {
  markNudgeSeen,
  nextOpenGroup,
  nudgeTitle,
  phaseCounts,
  phaseMilestone,
  remainingEntries,
  resumeTarget,
  shouldNudgeOnLeave,
  type NudgeStorage,
  type PhaseMilestone,
} from "@/lib/checklist/phase-nudge";
import { resolveChecklistEntry, type ChecklistRecord } from "@/lib/checklist/progress";
import { VISIBLE_CHECKLIST, conditionsFromKeys } from "@/lib/checklist/summary";
import type {
  ChecklistConditionKey,
  ChecklistEntry,
  ChecklistPhase,
  ChecklistTagName,
  ReportType,
} from "@/lib/checklist/types";
import type { CategoryId } from "@/lib/routes";
import { particleRo } from "@/lib/korean-particle";
import { haptic } from "@/lib/native";
import { cn } from "@/lib/utils";

const NONE: readonly ChecklistConditionKey[] = [];

// 항목은 마이페이지 카드와 같은 것을 센다(lib/checklist/summary.ts)
const CHECKLIST = VISIBLE_CHECKLIST;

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

/** 모두 끝낸 체크로 마지막 도장이 찍힌 뒤 큰 축하를 띄우기까지(ms). 도장을 먼저 보여 준다 */
const CELEBRATE_AFTER_STAMP_MS = 1000;
/** 모두 끝낸 순간: 도장을 본 뒤 맨 위 진행 링으로 올라가기까지(ms) */
const FINALE_AFTER_STAMP_MS = 900;
/** 맨 위로 부드럽게 올라가는 시간(ms). 올라간 뒤 링을 100%로 채운다 */
const FINALE_SCROLL_MS = 650;
/** 링이 다 차고 초록 고리가 퍼진 뒤 큰 축하를 띄우기까지(ms). 링 채우기(0.7초)와 고리(약 1.4초)를 보여 준다 */
const FINALE_TO_CELEBRATE_MS = 1400;
/** 시기 응원 문구를 보여 주는 시간(ms) */
const HINT_MS = 2800;
/** 시기를 넘어갈 때의 안내 창에 보여 줄 남은 항목 수. 더 있으면 "외 n개" */
const NUDGE_LIST_MAX = 4;
/** 안내 창이 닫히는 시간(ms, 시트 닫힘 애니메이션 200ms + 여유). 이 뒤에 스크롤·포커스를 옮긴다 */
const SHEET_CLOSE_MS = 260;
/** 짚어 준 항목의 테두리를 밝혀 두는 시간(ms) */
const HIGHLIGHT_MS = 1800;
/** 다시 들어와 이어서 할 칸으로 내려가기까지(ms). 화면이 그려지고 첫 화면 전환이 끝난 뒤 움직인다 */
const RESUME_DELAY_MS = 350;
/** 도장이 찍힌 뒤 아래 버튼이 "다음 시기로 갈까요?"로 바뀌기까지(ms). 도장을 먼저 보여 준다 */
const OFFER_AFTER_STAMP_MS = 700;

/** 진행 링 옆 안내 줄의 응원. 시기 응원(하나 남음·다 채움)과, 다시 들어왔을 때의 이어하기 안내 */
type ChecklistHint = PhaseMilestone | { kind: "resume"; phase: ChecklistPhase };

/**
 * 기록으로 다시 들어왔을 때 이어서 할 자리(lib/checklist/phase-nudge 의 resumeTarget).
 * 체크한 항목이 없거나 다 끝냈거나 둘러보기 중이면 null 이라 지금처럼 첫 시기 맨 위에서 시작한다
 */
function initialResume(record: ChecklistRecord | null) {
  if (!record || record.done.length === 0 || isDemoRunning()) return null;
  const reportType = reportTypeFor(record.category) ?? record.reportType;
  if (!reportType) return null;
  const effective = effectiveConditions(record.category, conditionsFromKeys(record.conditions));
  const groups = buildChecklistGroups(CHECKLIST.entries, reportType, effective);
  const target = resumeTarget(groups, Object.fromEntries(record.done.map((id) => [id, true])));
  return target ? { ...target, phase: groups[target.groupIndex].phase } : null;
}

/** 이 기기 저장소. 못 쓰는 환경(사생활 보호 모드 등)이면 null */
function deviceStorage(): NudgeStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

type PhaseNudge = { target: number; phase: ChecklistPhase; remaining: ChecklistEntry[]; total: number };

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
  // 다시 들어오면 할 차례인 시기·칸에서 이어 간다(처음 그릴 때 한 번만 정한다)
  const [resume] = useState(() => initialResume(record));
  const [groupIndex, setGroupIndex] = useState(resume?.groupIndex ?? 0);
  const [category, setCategory] = useState<CategoryId>(record?.category ?? initialCategory ?? "korean");
  const [chosenReportType, setChosenReportType] = useState<ReportType | null>(record?.reportType ?? null);
  const [conditions, setConditions] = useState<ChecklistConditions>(() => conditionsFromKeys(record?.conditions));
  // 기록에 남은 업종과 그 업종의 완료 표시. 1업종만 기록한다
  const [recordCategory, setRecordCategory] = useState<CategoryId | null>(record?.category ?? null);
  const [doneIds, setDoneIds] = useState<readonly string[]>(record?.done ?? []);
  // 모두 체크했을 때의 축하를 이미 보여 줬는지(기록에 남긴다). 풀었다 다시 체크해도 한 번만, 초기화하면 다시 보여 준다
  const [celebrated, setCelebrated] = useState(record?.celebrated ?? false);
  const [celebrating, setCelebrating] = useState(false);
  // 링·숫자·시기 막대가 보여 주는 체크. 체크 표시와 저장은 바로 하고, 이것만 별빛이 링에 닿을 때 따라 채운다
  const [shownIds, setShownIds] = useState<readonly string[]>(record?.done ?? []);
  const latestDone = useRef<readonly string[]>(record?.done ?? []);
  const [bursts, setBursts] = useState<SparkleBurst[]>([]);
  const burstSeq = useRef(0);
  const [ringPulse, setRingPulse] = useState(0);
  // 모두 끝낸 순간의 피날레. 맨 위로 올라갈 때까지 링·숫자를 직전 값에 붙잡아 두었다가(ringHold),
  // 링이 보이면 100%로 채우며 크게 튀게 한다(ringFinale)
  const [ringHold, setRingHold] = useState<{ count: number; pct: number } | null>(null);
  const [ringFinale, setRingFinale] = useState(0);
  // 방금 다 채워 도장을 "쾅" 찍을 시기. 이미 끝낸 시기를 다시 볼 때는 찍힌 채로만 보인다
  const [stampPhase, setStampPhase] = useState<ChecklistPhase | null>(null);
  const [listScope, animateList] = useAnimate<HTMLDivElement>();
  // 시기 응원(하나 남음·다 채움), 방금 다 채운 시기(막대 빛), 다음 시기 버튼 두근거림
  const [hint, setHint] = useState<ChecklistHint | null>(resume && { kind: "resume", phase: resume.phase });
  const [shinePhase, setShinePhase] = useState<ChecklistPhase | null>(null);
  const [nextPulse, setNextPulse] = useState(0);
  const [nextButton, animateNextButton] = useAnimate<HTMLButtonElement>();
  // 시기를 다 채워 도장이 찍힌 뒤 아래 버튼이 "다음으로 갈까요?"를 묻는 중인지. 누르거나 다른 체크를 하면 끝난다
  const [offering, setOffering] = useState(false);
  // 시기를 다 채우지 않고 넘어갈 때의 안내 창과, "남은 항목 보기"로 짚어 줄 항목
  const [nudge, setNudge] = useState<PhaseNudge | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(resume?.entryId ?? null);
  // 시기를 옮긴 뒤 화면을 어디로 보낼지. id 가 있으면 그 항목(첫 미완료)으로, null 이면 맨 위로.
  // 새 시기 목록이 그려진 뒤에 움직여야 해서 요청만 남기고 아래 효과에서 처리한다
  const [focusRequest, setFocusRequest] = useState<{ id: string | null; delay: number; seq: number } | null>(
    resume && { id: resume.entryId, delay: RESUME_DELAY_MS, seq: 0 },
  );
  const reduceMotion = useReducedMotion();
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const later = useCallback((run: () => void, ms: number) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      run();
    }, ms);
    timers.current.add(timer);
  }, []);
  // 기록이 있는 업종에서 다른 업종을 고르면 바로 바꾸지 않고 확인받는다
  const [pendingCategory, setPendingCategory] = useState<CategoryId | null>(entry.suggested);
  // 다른 업종의 진단에서 넘어와 모달을 띄웠는지. 모달 문구가 달라진다
  const [fromLink, setFromLink] = useState(entry.suggested !== null);
  const done = useMemo(() => Object.fromEntries(doneIds.map((id) => [id, true])), [doneIds]);
  const shown = useMemo(() => Object.fromEntries(shownIds.map((id) => [id, true])), [shownIds]);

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
  const allDone = allItems.length > 0 && doneCount === allItems.length;
  const shownCount = allItems.filter(({ entry }) => shown[entry.id]).length;
  const shownPct = allItems.length ? Math.round((shownCount / allItems.length) * 100) : 0;
  const shownPhases = phaseCounts(groups, shown);
  const safeGroupIndex = Math.min(groupIndex, Math.max(0, groups.length - 1));
  const group = groups[safeGroupIndex];
  const isLastGroup = safeGroupIndex >= groups.length - 1;
  // 아래 버튼이 갈 곳. 뒤쪽 시기를 먼저, 뒤에 없으면 앞쪽에서 남은 시기(lib/checklist/phase-nudge 의 nextOpenGroup)
  // 도장 뒤 묻는 중이면 남은 시기, 평소에는 바로 다음 시기, 마지막 시기면 앞쪽에 남은 시기. 갈 곳이 없으면 버튼이 없다
  const openGroup = nextOpenGroup(groups, done, safeGroupIndex);
  const nextTarget =
    offering && openGroup
      ? openGroup
      : !isLastGroup && groups[safeGroupIndex + 1]
        ? { index: safeGroupIndex + 1, phase: groups[safeGroupIndex + 1].phase, remaining: 0 }
        : openGroup && openGroup.index < safeGroupIndex
          ? openGroup
          : null;
  // 지금 보는 시기를 다 채웠으면(링이 채워진 뒤 기준) 도장을 보여 준다
  const groupStamped = !!group && group.items.length > 0 && group.items.every(({ entry }) => shown[entry.id]);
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

  // 화면을 떠나면 남은 연출 타이머를 멈춘다
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  // 다시 들어와 이어서 할 칸을 짚었으면 강조와 안내 줄을 잠시 뒤 거둔다
  useEffect(() => {
    if (!resume) return;
    later(
      () => setHighlightId((current) => (current === resume.entryId ? null : current)),
      RESUME_DELAY_MS + HIGHLIGHT_MS,
    );
    later(() => setHint((current) => (current?.kind === "resume" ? null : current)), RESUME_DELAY_MS + HINT_MS);
  }, [resume, later]);

  // 시기를 옮긴 뒤: 미완료 항목이 있으면 그 첫 항목으로 내려가 체크 칸에 포커스, 없으면 맨 위로.
  // 안내 창을 닫으며 옮길 때는 창이 닫히고 스크롤 잠금이 풀린 뒤에 움직인다(delay)
  useEffect(() => {
    if (!focusRequest) return;
    let frame = 0;
    const timer = setTimeout(() => {
      frame = requestAnimationFrame(() => {
        const behavior: ScrollBehavior = reduceMotion ? "auto" : "smooth";
        const row = focusRequest.id ? document.getElementById(`guide-row-${focusRequest.id}`) : null;
        if (row) {
          row.scrollIntoView({ behavior, block: "start" });
          document.getElementById(`guide-${focusRequest.id}`)?.focus({ preventScroll: true });
        } else {
          window.scrollTo({ top: 0, behavior });
        }
      });
    }, focusRequest.delay);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [focusRequest, reduceMotion]);

  // 한 시기를 다 채우면 다음 시기 버튼이 두 번 두근거려 다음으로 이끈다
  useEffect(() => {
    if (nextPulse === 0 || !nextButton.current) return;
    void animateNextButton(nextButton.current, { scale: [1, 1.05, 1, 1.05, 1] }, { duration: 1, ease: "easeInOut" });
  }, [nextPulse, animateNextButton, nextButton]);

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
    latestDone.current = nextDone;
    setDoneIds(nextDone);
    persist(nextDone, nextCelebrated);
  };
  /**
   * 체크한 자리(origin)에서 별을 진행 링으로 날린다. 스크롤해서 링이 가려져 시기 막대가 위에 떠 있으면
   * 떠 있는 막대의 그 시기 칸으로 날린다. 움직임 줄이기 설정이거나 날릴 곳을 못 찾으면 false (바로 채운다)
   */
  const launchSparkle = (origin: Point | null): boolean => {
    if (reduceMotion || !origin || !group) return false;
    const floating = document.querySelector('[data-floating-track][data-visible="true"]');
    const target = floating
      ? floating.querySelector(`[data-phase-bar="${group.phase}"]`)
      : document.querySelector('[data-sparkle-target="ring"]');
    if (!target) return false;
    const id = ++burstSeq.current;
    setBursts((list) => [...list, { id, from: origin, to: centerOf(target) }]);
    later(() => setBursts((list) => list.filter((burst) => burst.id !== id)), SPARKLE_DONE_MS);
    return true;
  };
  /** 도장을 찍는다. 찍히는 순간 목록이 살짝 흔들린다 */
  const stampPhaseNow = (phase: ChecklistPhase) => {
    setStampPhase(phase);
    later(() => setStampPhase((current) => (current === phase ? null : current)), 1500);
    if (!reduceMotion && listScope.current) {
      void animateList(
        listScope.current,
        { x: [0, -3, 3, -2, 1, 0] },
        { duration: 0.32, delay: STAMP_IMPACT_S, ease: "easeOut" },
      );
    }
  };
  /** 시기가 하나 남았거나 다 찼을 때의 응원. 다 채웠으면 막대에 빛이 지나가고 다음 시기 버튼이 두근거린다 */
  const cheerPhase = (milestone: PhaseMilestone, leadsToNext: boolean) => {
    setHint(milestone);
    later(() => setHint((current) => (current === milestone ? null : current)), HINT_MS);
    if (milestone.kind !== "complete") return;
    setShinePhase(milestone.phase);
    stampPhaseNow(milestone.phase);
    later(() => setShinePhase((current) => (current === milestone.phase ? null : current)), 1600);
    if (!leadsToNext) return;
    // 도장을 먼저 보여 준 뒤 아래 버튼이 다음으로 갈지 묻고 두근거린다. 자동으로 넘기지는 않는다
    later(() => {
      setOffering(true);
      setNextPulse((count) => count + 1);
    }, OFFER_AFTER_STAMP_MS);
  };
  const toggleDone = (id: string, checked: boolean, origin: Point | null = null) => {
    const nextDone = checked ? [...doneIds.filter((d) => d !== id), id] : doneIds.filter((d) => d !== id);
    const nextMap = Object.fromEntries(nextDone.map((d) => [d, true]));
    const milestone = checked ? phaseMilestone(phaseCounts(groups, done), phaseCounts(groups, nextMap)) : null;
    // 지금 시기를 다 채웠고 아직 남은 시기가 있으면(앞쪽이어도) 다음으로 안내한다
    const leadsToNext = milestone?.phase === group?.phase && nextOpenGroup(groups, nextMap, safeGroupIndex) !== null;
    setOffering(false);
    // 이번 체크로 처음 모두 끝냈으면 축하한다. 한 번 보여 주면 기록에 남겨 다시 띄우지 않는다
    const finished = checked && allItems.length > 0 && allItems.every(({ entry }) => nextDone.includes(entry.id));
    const firstFinish = finished && !celebrated;
    if (firstFinish) {
      setCelebrated(true);
      updateDone(nextDone, true);
    } else {
      updateDone(nextDone);
    }
    // 별이 링에 닿는 순간 링·숫자·막대를 채운다. 모두 끝냈으면 큰 축하가 시기 응원을 대신한다
    // 모두 끝냈으면 링·숫자만 맨 위로 올라갈 때까지 직전 값에 붙잡아 둔다(막대·도장은 바로 채운다)
    const held = { count: shownCount, pct: shownPct };
    const arrive = () => {
      if (firstFinish && !reduceMotion) setRingHold(held);
      setShownIds(latestDone.current);
      if (!checked) return;
      setRingPulse((count) => count + 1);
      haptic("light");
      if (firstFinish) {
        // 마지막 시기 도장을 먼저 찍고, 맨 위로 올라가 링이 100%로 차는 것을 보여 준 뒤 큰 축하를 띄운다
        const stamped = milestone?.kind === "complete";
        if (stamped) stampPhaseNow(milestone.phase);
        if (reduceMotion) {
          window.scrollTo({ top: 0 });
          later(() => setCelebrating(true), stamped ? CELEBRATE_AFTER_STAMP_MS : 0);
        } else {
          finale(stamped ? FINALE_AFTER_STAMP_MS : 0);
        }
      } else if (milestone && !finished) cheerPhase(milestone, leadsToNext);
    };
    if (checked && launchSparkle(origin)) later(arrive, SPARKLE_ARRIVE_MS);
    else arrive();
  };
  /**
   * 모두 끝낸 순간의 피날레. 도장을 본 뒤(delay) 진행 링이 화면에 없으면 맨 위로 올라가고,
   * 링을 100%로 채우며 크게 튀게 한 다음 큰 축하를 띄운다
   */
  const finale = (delay: number) => {
    later(() => {
      const ring = document.querySelector('[data-sparkle-target="ring"]')?.getBoundingClientRect();
      // 위쪽 고정 헤더에 가리지 않고 화면 안에 보이면 올라가지 않는다
      const ringVisible = !!ring && ring.top > 80 && ring.bottom < window.innerHeight;
      if (!ringVisible) window.scrollTo({ top: 0, behavior: "smooth" });
      later(
        () => {
          setRingHold(null);
          setRingFinale((count) => count + 1);
          haptic("medium");
          later(() => setCelebrating(true), FINALE_TO_CELEBRATE_MS);
        },
        ringVisible ? 0 : FINALE_SCROLL_MS,
      );
    }, delay);
  };
  /** 체크를 모두 지운다. 축하도 처음부터 다시 받을 수 있다 */
  const resetDone = () => {
    setCelebrated(false);
    updateDone([], false);
    setShownIds([]);
    setHint(null);
    setOffering(false);
    setRingHold(null);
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
  /** 시기를 옮긴다. 그 시기에 미완료 항목이 있으면 첫 미완료 항목으로, 다 끝냈으면 맨 위로 보낸다 */
  const goGroup = (next: number, delay = 0) => {
    setGroupIndex(next);
    setOffering(false);
    const firstOpen = remainingEntries(groups[next], done)[0]?.id ?? null;
    setFocusRequest((prev) => ({ id: firstOpen, delay, seq: (prev?.seq ?? 0) + 1 }));
  };
  /**
   * 다음 시기로 넘어간다. 지금 시기에 남은 항목이 있으면 이 업종·시기에서 처음 한 번만 안내 창을 띄운다.
   * 둘러보기 중에는 띄우지 않는다
   */
  const leaveTo = (target: number) => {
    if (group && target > safeGroupIndex && !isDemoRunning()) {
      const remaining = remainingEntries(group, done);
      const storage = deviceStorage();
      if (shouldNudgeOnLeave(storage, category, group.phase, remaining.length)) {
        markNudgeSeen(storage, category, group.phase);
        setNudge({ target, phase: group.phase, remaining, total: group.items.length });
        return;
      }
    }
    goGroup(target);
  };
  /** 안내 창에서 "남은 항목 보기": 창을 닫고 첫 남은 항목으로 내려가 잠깐 강조한다 */
  const showRemaining = () => {
    const first = nudge?.remaining[0];
    setNudge(null);
    if (!first) return;
    // 창이 닫히고 스크롤 잠금이 풀린 뒤에 내려간다
    setFocusRequest((prev) => ({ id: first.id, delay: SHEET_CLOSE_MS, seq: (prev?.seq ?? 0) + 1 }));
    later(() => highlightEntry(first.id), SHEET_CLOSE_MS);
  };
  /** 항목의 테두리를 잠깐 밝힌다 */
  const highlightEntry = (id: string) => {
    setHighlightId(id);
    later(() => setHighlightId((current) => (current === id ? null : current)), HIGHLIGHT_MS);
  };
  /**
   * 안내 줄의 "다음 할 일"을 누르면 그 항목으로 간다. 다른 시기에 있으면 그 시기로 옮긴 뒤 내려가 강조한다.
   * 다음 할 일은 전체에서 가장 앞의 빈 칸이다(안내 줄과 같은 기준)
   */
  const jumpToNext = () => {
    const target = resumeTarget(groups, done);
    if (!target) return;
    setGroupIndex(target.groupIndex);
    setOffering(false);
    setFocusRequest((prev) => ({ id: target.entryId, delay: 0, seq: (prev?.seq ?? 0) + 1 }));
    highlightEntry(target.entryId);
  };
  const skipToNext = () => {
    if (!nudge) return;
    const target = nudge.target;
    setNudge(null);
    goGroup(target, SHEET_CLOSE_MS);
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
    latestDone.current = [];
    setDoneIds([]);
    setShownIds([]);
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
              <span className="inline-flex items-center justify-center shrink-0 rounded-full bg-secondary px-2.5 py-1 text-xs font-bold text-ink-600">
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
                  done={shown}
                  doneCount={ringHold?.count ?? shownCount}
                  total={allItems.length}
                  donePct={ringHold?.pct ?? shownPct}
                  activeIndex={safeGroupIndex}
                  ringPulse={ringPulse}
                  ringFinale={ringFinale}
                  hint={hint}
                  shinePhase={shinePhase}
                  showReset={doneCount > 0}
                  onReset={resetDone}
                  onSelectGroup={leaveTo}
                  onJumpNext={jumpToNext}
                />
              )}

              {group && (
                <div ref={listScope} data-checklist-list="" className="relative">
                  <AnimatePresence>
                    {groupStamped && (
                      <PhaseStamp key={group.phase} phase={group.phase} stamping={stampPhase === group.phase} />
                    )}
                  </AnimatePresence>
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
                        highlight={highlightId === entry.id}
                        onToggle={(checked, origin) => toggleDone(entry.id, checked, origin)}
                        onGo={entry.action === "map" ? onGoMap : onGoContract}
                      />
                    ))}
                  </ul>
                </div>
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
          {/*
            체크리스트 단계에서는 다음 시기로 넘기는 버튼이 화면 아래에 따라다닌다.
            - 평소: 바로 다음 시기. 마지막 시기면 앞쪽에 남은 시기가 있을 때만 그 시기로 안내한다
            - 지금 시기를 다 채워 도장이 찍힌 뒤(offering): 남은 시기로 "○○으로 갈까요?"를 묻고 파동이 번진다.
              뒤쪽이 다 끝났으면 앞쪽에 남은 시기로 안내한다. 자동으로 넘기지 않는다
          */}
          {step === LAST_STEP && nextTarget && (
            <NextPhaseButton
              buttonRef={nextButton}
              offering={offering}
              target={nextTarget}
              current={safeGroupIndex}
              reduceMotion={!!reduceMotion}
              onGo={leaveTo}
            />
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

      {/* 체크한 자리에서 진행 링(또는 떠 있는 시기 막대)으로 날아가는 별빛 */}
      <SparkleLayer bursts={bursts} />
      {/* 스크롤해서 시기 막대가 가려지면 같은 막대가 위에 떠서 따라온다 */}
      {step === LAST_STEP && groups.length > 0 && (
        <FloatingPhaseTrack
          phases={shownPhases}
          activeIndex={safeGroupIndex}
          onSelect={leaveTo}
          shinePhase={shinePhase}
        />
      )}

      {/* 시기를 다 채우지 않고 넘어갈 때, 업종·시기마다 처음 한 번만 남은 항목을 알려 준다 */}
      <Sheet open={nudge !== null} onOpenChange={(open) => !open && setNudge(null)}>
        {/* 닫을 때 원래 버튼으로 포커스를 돌려주지 않는다. 옮긴 시기의 항목이나 맨 위로 직접 보낸다 */}
        <SheetContent side="adaptive" className="gap-0" onCloseAutoFocus={(event) => event.preventDefault()}>
          {nudge && <PhaseNudgeBody nudge={nudge} onShowRemaining={showRemaining} onSkip={skipToNext} />}
        </SheetContent>
      </Sheet>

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
 * 체크리스트 아래를 따라다니는 다음 시기 버튼.
 * - 평소: `다음 시기: 영업신고 전`. 갈 곳이 앞쪽 시기면 `계약 전에 2개 남았어요`
 * - 도장이 찍힌 뒤(offering): `영업신고 전으로 갈까요?`. 버튼 둘레로 파동이 번진다.
 *   버튼이 넓어 가이드 다음 버튼의 크기 키우기 파동(coach-ripple)은 옆 `이전` 버튼까지 덮으므로,
 *   크기와 상관없이 둘레 12px 만 번지는 coach-pulse 를 두 번 엇갈려 쓴다
 */
function NextPhaseButton({
  buttonRef,
  offering,
  target,
  current,
  reduceMotion,
  onGo,
}: {
  buttonRef: React.RefObject<HTMLButtonElement | null>;
  offering: boolean;
  /** 갈 시기와 그 시기에 남은 항목 수 */
  target: { index: number; phase: ChecklistPhase; remaining: number };
  /** 지금 보는 시기. 갈 곳이 이보다 앞이면 `남았어요`로 안내한다 */
  current: number;
  reduceMotion: boolean;
  onGo: (index: number) => void;
}) {
  const backward = target.index < current;
  const label = backward
    ? `${target.phase}에 ${target.remaining}개 남았어요`
    : offering
      ? `${target.phase}${particleRo(target.phase)} 갈까요?`
      : `다음 시기: ${target.phase}`;
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={() => onGo(target.index)}
      className="relative flex min-h-12 min-w-0 flex-1 items-center justify-center gap-1 rounded-2xl bg-primary px-3 font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
    >
      {offering && !reduceMotion && (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[inherit] animate-[coach-pulse_1.7s_ease-out_infinite]"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[inherit] animate-[coach-pulse_1.7s_ease-out_0.85s_infinite]"
          />
        </>
      )}
      <span className="truncate">{label}</span>
      <ChevronRight className="size-5 shrink-0" aria-hidden="true" />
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
  ringPulse,
  ringFinale,
  hint,
  shinePhase,
  showReset,
  onReset,
  onSelectGroup,
  onJumpNext,
}: {
  groups: ChecklistGroup[];
  done: Record<string, boolean>;
  doneCount: number;
  total: number;
  donePct: number;
  activeIndex: number;
  /** 별이 링에 닿을 때마다 늘어난다. 링이 "통" 하고 커졌다 돌아온다 */
  ringPulse: number;
  /** 모두 끝낸 순간 늘어난다. 링이 크게 튀고 초록 고리가 퍼진다 */
  ringFinale: number;
  /** 시기 응원. 있으면 "다음 할 일" 줄 자리에 잠깐 보여 준다(자리를 새로 만들지 않아 항목이 밀리지 않는다) */
  hint: ChecklistHint | null;
  shinePhase: ChecklistPhase | null;
  showReset: boolean;
  onReset: () => void;
  onSelectGroup: (index: number) => void;
  /** "다음 할 일"을 누르면 그 항목으로 간다 */
  onJumpNext: () => void;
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
        <RingPop pulse={ringPulse} finale={ringFinale} target="ring">
          <ProgressRing percent={donePct} complete={complete} />
        </RingPop>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-primary">전체 진행</p>
          <p className="text-lg font-extrabold text-foreground tabular-nums" aria-live="polite">
            {doneCount}/{total}개 완료
          </p>
          {hint && !complete ? (
            <p
              key={`${hint.kind}-${hint.phase}`}
              aria-live="polite"
              className={cn(
                "flex items-center gap-1 truncate text-xs font-bold motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1",
                hint.kind === "complete" ? "text-success-700" : "text-primary",
              )}
            >
              {hint.kind === "complete" ? (
                <Check className="size-3.5 shrink-0" strokeWidth={3} aria-hidden="true" />
              ) : (
                <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">
                {hint.kind === "complete"
                  ? `${hint.phase} 단계를 모두 챙겼어요!`
                  : hint.kind === "resume"
                    ? `이어서 할 차례예요 · ${hint.phase} 단계`
                    : `1개만 더 하면 ${hint.phase} 단계 완성이에요!`}
              </span>
            </p>
          ) : complete || !next ? (
            <p className="truncate text-xs text-ink-500">{complete ? "모두 챙겼어요" : ""}</p>
          ) : (
            // 누르면 그 항목으로 내려가 강조한다. 누를 수 있게 보이도록 화살표와 밑줄을 단다
            <button
              type="button"
              onClick={onJumpNext}
              className="-my-1 flex max-w-full min-w-0 items-center gap-0.5 py-1 text-left text-xs text-ink-500 transition-colors hover:text-primary"
            >
              <span className="truncate underline decoration-line-strong underline-offset-2">다음 할 일 · {next}</span>
              <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
            </button>
          )}
        </div>
        {showReset && (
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
      <div data-phase-track-anchor="">
        <PhaseTrack phases={phases} activeIndex={activeIndex} onSelect={onSelectGroup} shinePhase={shinePhase} />
      </div>
    </div>
  );
}

/**
 * 시기를 다 채우지 않고 넘어갈 때의 안내 창 내용. 남은 항목과 그 시기 진행을 보여 주고,
 * 남은 항목을 보러 갈지(주 버튼) 그대로 다음 시기로 갈지 고른다. 막지는 않는다
 */
function PhaseNudgeBody({
  nudge,
  onShowRemaining,
  onSkip,
}: {
  nudge: PhaseNudge;
  onShowRemaining: () => void;
  onSkip: () => void;
}) {
  const { phase, remaining, total } = nudge;
  const doneInPhase = total - remaining.length;
  const listed = remaining.slice(0, NUDGE_LIST_MAX);
  const more = remaining.length - listed.length;
  return (
    <>
      <SheetHeader>
        <SheetTitle className="flex items-center gap-1.5 text-lg font-extrabold text-foreground">
          <Sparkles className="size-5 shrink-0 text-brand" aria-hidden="true" />
          {nudgeTitle(phase, remaining.length, total)}
        </SheetTitle>
        <SheetDescription className="text-sm text-ink-600">
          {remaining.length}개만 더 체크하면 {phase} 단계 완성이에요!
        </SheetDescription>
      </SheetHeader>
      <div className="space-y-3 px-5">
        <div className="flex items-center gap-3 rounded-2xl bg-secondary p-3">
          <ProgressRing percent={Math.round((doneInPhase / total) * 100)} complete={false} />
          <div className="min-w-0">
            <p className="text-xs font-bold text-primary">{phase}</p>
            <p className="font-extrabold text-foreground tabular-nums">
              {doneInPhase}/{total}개 완료
            </p>
          </div>
        </div>
        <ul aria-label={`${phase} 남은 항목`} className="space-y-1.5">
          {listed.map((entry) => (
            <li key={entry.id} className="flex items-center gap-2 text-sm">
              <span className="size-1.5 shrink-0 rounded-full bg-brand" aria-hidden="true" />
              <span className="min-w-0 truncate font-bold text-foreground">{entry.title}</span>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center justify-center rounded-md px-1.5 py-0.5 text-xs font-bold",
                  TAG_STYLE[entry.tag],
                )}
              >
                {entry.tag}
              </span>
            </li>
          ))}
          {more > 0 && <li className="pl-3.5 text-xs text-ink-500">외 {more}개</li>}
        </ul>
      </div>
      <div className="flex gap-2 p-5 pb-[calc(1.25rem+var(--safe-bottom))] sm:pb-5">
        <button
          type="button"
          onClick={onSkip}
          className="flex min-h-12 flex-1 items-center justify-center rounded-2xl border border-input bg-card px-3 font-bold text-ink-600"
        >
          다음 시기로
        </button>
        <button
          type="button"
          onClick={onShowRemaining}
          className="flex min-h-12 flex-1 items-center justify-center rounded-2xl bg-primary px-3 font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          남은 항목 보기
        </button>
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
  highlight = false,
  onToggle,
  onGo,
  coach,
}: {
  /** 사용법 안내(components/coach)가 짚을 항목이면 그 이름 */
  coach?: string;
  entry: ChecklistEntry;
  matchedConditions: ChecklistConditionKey[];
  checked: boolean;
  /** 시기 안내 창에서 "남은 항목 보기"로 짚어 줄 때 잠깐 테두리를 밝힌다 */
  highlight?: boolean;
  /** origin: 체크 동그라미의 화면 좌표. 별빛이 여기서 출발한다 */
  onToggle: (checked: boolean, origin: Point | null) => void;
  onGo: () => void;
}) {
  const id = `guide-${entry.id}`;
  const circle = useRef<HTMLSpanElement>(null);
  const reasons = CHECKLIST_CONDITIONS.filter((c) => matchedConditions.includes(c.key)).map((c) => c.label);
  return (
    <li
      id={`guide-row-${entry.id}`}
      data-coach={coach}
      className={cn(
        // 시기를 옮겨 이 항목으로 내려올 때 위쪽 헤더·떠 있는 시기 막대에 가리지 않게 띄운다
        "scroll-mt-[calc(var(--sticky-top)+4.5rem)] rounded-2xl border p-3.5 transition-[color,background-color,border-color,box-shadow] duration-300",
        checked ? "border-success-line bg-success-soft" : "border-border bg-card",
        highlight && "ring-2 ring-primary ring-offset-2 ring-offset-card",
      )}
    >
      <div className="flex items-start gap-3">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onToggle(e.target.checked, circle.current ? centerOf(circle.current) : null)}
          className="peer sr-only"
        />
        <label
          htmlFor={id}
          aria-hidden="true"
          className="-m-2.5 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-ring"
        >
          <span
            ref={circle}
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
              &lsquo;{reasons.join("’, ‘")}&rsquo;라서 꼭 해야 해요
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
