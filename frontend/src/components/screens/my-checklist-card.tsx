"use client";

import { Check, ChevronRight, ListChecks, PartyPopper } from "lucide-react";
import { useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";

import { CATEGORIES } from "@/lib/categories";
import { accountSyncEnabled, loadAccountChecklistRecord } from "@/lib/checklist/account";
import { loadChecklistRecord, type ChecklistRecord } from "@/lib/checklist/progress";
import { summarizeChecklist, type ChecklistSummary } from "@/lib/checklist/summary";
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

/** `12월 2일 저장`. 날짜를 읽을 수 없으면 빈 문자열 */
export function savedLabel(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : `${date.getMonth() + 1}월 ${date.getDate()}일 저장`;
}

/**
 * 링 그라데이션 색(globals.css 토큰). 시작점(위)은 밝게, 끝으로 갈수록 진하게.
 * 진행 중은 브랜드 주황, 모두 끝내면 초록
 */
const RING_STOPS = {
  progress: ["var(--brand-300)", "var(--accent-coral)", "var(--primary)"],
  complete: ["var(--success-line)", "var(--success-500)", "var(--success)"],
} as const;

/** 진행률 링. 가운데에 %를 쓴다. 선은 토큰 색의 그라데이션이다 */
function ProgressRing({ percent, complete }: { percent: number; complete: boolean }) {
  const radius = 24;
  const circumference = 2 * Math.PI * radius;
  // 한 화면에 링이 여러 개여도 그라데이션 id 가 겹치지 않게 한다
  const gradientId = `ring-${useId().replace(/:/g, "")}`;
  const stops = RING_STOPS[complete ? "complete" : "progress"];
  return (
    <span className="relative flex size-16 shrink-0 items-center justify-center">
      <svg viewBox="0 0 56 56" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
        <defs>
          {/* 링을 -90° 돌려 그리므로 이 방향이 화면에서는 위(시작) → 아래로 흐른다 */}
          <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            {stops.map((color, index) => (
              <stop key={color} offset={`${(index / (stops.length - 1)) * 100}%`} style={{ stopColor: color }} />
            ))}
          </linearGradient>
        </defs>
        <circle cx="28" cy="28" r={radius} fill="none" strokeWidth="5" className="stroke-muted" />
        <circle
          cx="28"
          cy="28"
          r={radius}
          fill="none"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - percent / 100)}
          stroke={`url(#${gradientId})`}
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>
      {complete ? (
        <Check className="relative size-6 text-success-500" strokeWidth={3} aria-hidden="true" />
      ) : (
        <span className="relative text-sm font-extrabold text-foreground tabular-nums">
          {percent}
          <span className="text-[10px] text-ink-500">%</span>
        </span>
      )}
    </span>
  );
}

/** 시기별 진행 막대. 지금 할 차례인 시기의 이름을 강조한다 */
function PhaseTrack({ phases }: { phases: ChecklistSummary["phases"] }) {
  const states = phaseStates(phases);
  return (
    <ol aria-label="시기별 진행" className="flex gap-1.5">
      {phases.map((phase, index) => {
        const state = states[index];
        const fill = phase.total ? Math.round((phase.done / phase.total) * 100) : 0;
        return (
          <li
            key={phase.phase}
            aria-current={state === "current" ? "step" : undefined}
            className="min-w-0 flex-1 space-y-1.5"
          >
            <span className="block h-1.5 overflow-hidden rounded-full bg-muted">
              <span
                className={cn(
                  "block h-full rounded-full transition-[width] duration-700 ease-out",
                  state === "done" ? "bg-success-500" : "bg-primary",
                )}
                style={{ width: `${fill}%` }}
              />
            </span>
            <span className="flex items-baseline justify-between gap-1 text-[11px] leading-tight">
              <span
                className={cn(
                  "truncate font-bold",
                  state === "current" ? "text-primary" : state === "done" ? "text-success-700" : "text-ink-400",
                )}
              >
                {phase.phase}
              </span>
              <span className="shrink-0 text-ink-400 tabular-nums">
                {phase.done}/{phase.total}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const CARD = "rounded-3xl border border-border bg-card p-5 shadow-sm";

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
  if (!summary) {
    return (
      <section aria-labelledby="my-checklist" className={cn(CARD, "flex items-center gap-4")}>
        <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-primary-soft text-primary">
          <ListChecks className="size-6" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <h2 id="my-checklist" className="font-extrabold text-foreground">
            창업 체크리스트
          </h2>
          <span className="block text-sm text-ink-500">업종에 맞는 준비를 시기별로 챙겨 드려요.</span>
        </span>
        <button
          type="button"
          onClick={onOpen}
          className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-primary px-4 text-sm font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          시작하기
        </button>
      </section>
    );
  }

  const categoryName = CATEGORIES.find((c) => c.id === summary.category)?.name ?? "";
  const complete = summary.total > 0 && summary.done === summary.total;
  const meta = [summary.reportType, savedLabel(updatedAt)].filter(Boolean).join(" · ");
  return (
    <section aria-labelledby="my-checklist" className={cn(CARD, "p-0")}>
      {/* 카드 전체가 누르는 영역이다. 누르면 이 기록의 체크리스트를 이어서 연다 */}
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${categoryName} 체크리스트 이어서 하기`}
        className="group block w-full space-y-4 rounded-3xl p-5 text-left transition-colors hover:bg-secondary focus-visible:outline-2 focus-visible:outline-primary"
      >
        <span className="flex items-center gap-4">
          <ProgressRing percent={summary.percent} complete={complete} />
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-bold text-primary">창업 체크리스트</span>
            <span id="my-checklist" className="block truncate text-lg font-extrabold text-foreground">
              {categoryName} 창업 준비
            </span>
            <span className="block truncate text-xs text-ink-500 tabular-nums">
              {summary.total > 0 ? `${summary.done}/${summary.total}개 완료` : "신고 종류를 골라 주세요"}
              {meta && ` · ${meta}`}
            </span>
          </span>
          <ChevronRight
            className="size-5 shrink-0 text-ink-300 transition-transform group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </span>

        {summary.phases.length > 0 && <PhaseTrack phases={summary.phases} />}

        {complete ? (
          <span className="flex items-center gap-2 rounded-2xl bg-success-soft px-3.5 py-2.5 text-sm font-bold text-success-700">
            <PartyPopper className="size-4 shrink-0" aria-hidden="true" />
            모두 챙겼어요. 영업 가능 여부는 관할 구청에 한 번 확인해 주세요.
          </span>
        ) : (
          summary.next && (
            <span className="flex items-center gap-2 rounded-2xl bg-secondary px-3.5 py-2.5 text-sm group-hover:bg-card">
              <span className="shrink-0 rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-extrabold text-primary">
                다음 할 일
              </span>
              <span className="min-w-0 truncate font-bold text-foreground">{summary.next.title}</span>
            </span>
          )
        )}
      </button>
    </section>
  );
}
