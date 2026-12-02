"use client";

import { Check, ChevronRight, ListChecks } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { CATEGORIES } from "@/lib/categories";
import { accountSyncEnabled, loadAccountChecklistRecord } from "@/lib/checklist/account";
import { loadChecklistRecord, type ChecklistRecord } from "@/lib/checklist/progress";
import { summarizeChecklist, type ChecklistSummary } from "@/lib/checklist/summary";
import { formatRecordTime } from "@/lib/my-report-view";
import { cn } from "@/lib/utils";

const noSubscribe = () => () => {};

type CardState = { record: ChecklistRecord | null; updatedAt: string | null };

/**
 * 마이페이지 체크리스트 기록 (SCRUM-282). 로그인하면 계정 기록(A35)을, 불러오는 동안과 실패하면 이 브라우저 기록을 보여 준다.
 * 계정 기록이 없고 이 브라우저 기록만 있으면 체크리스트 화면처럼 계정에 올린다(lib/checklist/account.ts).
 */
function useChecklistCard(): CardState {
  // 정적 HTML 은 기록 없이 그리고, 브라우저에서 한 번 다시 그리며 이 브라우저 기록을 읽는다
  const hydrated = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  const local = useMemo(() => (hydrated ? loadChecklistRecord() : null), [hydrated]);
  const [account, setAccount] = useState<CardState | null>(null);
  useEffect(() => {
    if (!hydrated || !accountSyncEnabled()) return;
    const controller = new AbortController();
    void loadAccountChecklistRecord({ local, signal: controller.signal }).then((result) => {
      if (controller.signal.aborted || result.status === "failed") return;
      setAccount({ record: result.record, updatedAt: result.updatedAt });
    });
    return () => controller.abort();
  }, [hydrated, local]);
  return account ?? { record: local, updatedAt: null };
}

export function MyChecklistCard({ onOpen }: { onOpen: () => void }) {
  const { record, updatedAt } = useChecklistCard();
  const summary = useMemo(() => (record ? summarizeChecklist(record) : null), [record]);
  return <ChecklistCardView summary={summary} updatedAt={updatedAt} onOpen={onOpen} />;
}

type PhaseState = "done" | "current" | "upcoming";

/** 다 끝낸 시기는 done, 아직 남은 첫 시기는 current(지금 할 차례), 그 뒤는 upcoming */
export function phaseStates(phases: ChecklistSummary["phases"]): PhaseState[] {
  const current = phases.findIndex((phase) => phase.done < phase.total);
  return phases.map((_, index) =>
    current === -1 || index < current ? "done" : index === current ? "current" : "upcoming",
  );
}

const NODE_STYLE: Record<PhaseState, string> = {
  done: "bg-primary text-primary-foreground",
  current: "border-2 border-primary bg-card text-primary",
  upcoming: "bg-muted text-ink-400",
};

/** 시기별 로드맵. 칸 사이 선은 앞 시기를 다 끝냈으면 채운다 */
function PhaseRoadmap({ phases }: { phases: ChecklistSummary["phases"] }) {
  const states = phaseStates(phases);
  return (
    <span role="list" aria-label="시기별 진행" className="mt-3 flex">
      {phases.map((phase, index) => (
        <span
          key={phase.phase}
          role="listitem"
          aria-current={states[index] === "current" ? "step" : undefined}
          className="relative flex flex-1 flex-col items-center gap-1 text-center"
        >
          {index > 0 && (
            <span
              aria-hidden="true"
              className={cn(
                "absolute top-3.5 right-1/2 h-0.5 w-full -translate-y-1/2",
                states[index - 1] === "done" ? "bg-primary" : "bg-muted",
              )}
            />
          )}
          <span
            className={cn(
              "relative flex size-7 items-center justify-center rounded-full text-xs font-extrabold",
              NODE_STYLE[states[index]],
            )}
          >
            {states[index] === "done" ? <Check className="size-4" aria-hidden="true" /> : index + 1}
          </span>
          <span className={cn("text-xs font-bold", states[index] === "upcoming" ? "text-ink-400" : "text-foreground")}>
            {phase.phase}
          </span>
          <span className="text-[11px] text-ink-500 tabular-nums">
            {phase.done}/{phase.total}
          </span>
        </span>
      ))}
    </span>
  );
}

/** 그리기만 하는 부분. 테스트에서 상태별로 그려 본다 */
export function ChecklistCardView({
  summary,
  updatedAt,
  onOpen,
}: {
  summary: ChecklistSummary | null;
  updatedAt: string | null;
  onOpen: () => void;
}) {
  const categoryName = summary ? (CATEGORIES.find((c) => c.id === summary.category)?.name ?? "") : "";
  const savedAt = updatedAt ? formatRecordTime(updatedAt) : "";
  const meta = summary
    ? [categoryName, summary.reportType, savedAt && `${savedAt} 저장`].filter(Boolean).join(" · ")
    : "업종별로 챙길 일을 시기 순서로 알려 드려요.";
  return (
    <section aria-labelledby="my-checklist" className="rounded-3xl border border-border bg-card shadow-sm">
      {/* 카드 전체가 한 번에 누르는 영역이다. 기록이 있으면 이어서, 없으면 처음부터 */}
      <button
        type="button"
        onClick={onOpen}
        aria-label={summary ? `${categoryName} 체크리스트 이어서 하기` : "체크리스트 시작하기"}
        className="block w-full rounded-3xl p-4 text-left transition-colors hover:bg-secondary focus-visible:outline-2 focus-visible:outline-primary"
      >
        <span className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
            <ListChecks className="size-5" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span id="my-checklist" className="block font-extrabold text-foreground">
              체크리스트
            </span>
            <span className="block truncate text-xs text-ink-500 tabular-nums">{meta}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-0.5 text-sm font-extrabold text-primary tabular-nums">
            {summary ? (summary.total > 0 ? `${summary.percent}%` : "이어서") : "시작하기"}
            <ChevronRight className="size-4" aria-hidden="true" />
          </span>
        </span>
        {summary &&
          (summary.phases.length > 0 ? (
            <PhaseRoadmap phases={summary.phases} />
          ) : (
            <span className="mt-2 block text-sm text-ink-500">신고 종류를 고르면 할 일이 보여요.</span>
          ))}
      </button>
    </section>
  );
}
