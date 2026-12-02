"use client";

import { Check } from "lucide-react";
import { useId } from "react";

import type { ChecklistPhaseProgress } from "@/lib/checklist/summary";
import { cn } from "@/lib/utils";

/*
 * 체크리스트 진행 표시 (SCRUM-282). 마이페이지 카드와 체크리스트 화면이 같은 모양으로 쓴다.
 */

type PhaseState = "done" | "current" | "upcoming";

/** 다 끝낸 시기는 done, 아직 남은 첫 시기는 current(지금 할 차례), 그 뒤는 upcoming */
export function phaseStates(phases: readonly ChecklistPhaseProgress[]): PhaseState[] {
  const current = phases.findIndex((phase) => phase.done < phase.total);
  return phases.map((_, index) =>
    current === -1 || index < current ? "done" : index === current ? "current" : "upcoming",
  );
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
export function ProgressRing({ percent, complete }: { percent: number; complete: boolean }) {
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

type TrackProps = {
  phases: readonly ChecklistPhaseProgress[];
  /** 누를 수 있게 할 때(체크리스트 화면의 시기 탭) 지금 보고 있는 시기 */
  activeIndex?: number;
  /** 주면 시기마다 누르는 버튼이 된다. 없으면 보여 주기만 한다(마이페이지 카드) */
  onSelect?: (index: number) => void;
};

/** 시기 한 칸: 진행 막대 + 이름·완료 수. 다 끝낸 시기는 초록, 지금 할 차례는 주황 글씨 */
function PhaseCell({ phase, state }: { phase: ChecklistPhaseProgress; state: PhaseState }) {
  const fill = phase.total ? Math.round((phase.done / phase.total) * 100) : 0;
  return (
    <>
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
    </>
  );
}

/** 시기별 진행 막대 (계약 전 → 영업신고 전 → 개업 전후) */
export function PhaseTrack({ phases, activeIndex, onSelect }: TrackProps) {
  const states = phaseStates(phases);
  if (onSelect) {
    return (
      <div role="group" aria-label="체크리스트 시기" className="flex gap-1">
        {phases.map((phase, index) => {
          const active = index === activeIndex;
          return (
            <button
              type="button"
              key={phase.phase}
              aria-pressed={active}
              onClick={() => onSelect(index)}
              className={cn(
                "min-h-11 min-w-0 flex-1 space-y-1.5 rounded-xl px-2 py-2 text-left transition-colors",
                active ? "bg-card shadow-sm ring-1 ring-border" : "hover:bg-card/60",
              )}
            >
              <PhaseCell phase={phase} state={states[index]} />
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <ol aria-label="시기별 진행" className="flex gap-1.5">
      {phases.map((phase, index) => (
        <li
          key={phase.phase}
          aria-current={states[index] === "current" ? "step" : undefined}
          className="min-w-0 flex-1 space-y-1.5"
        >
          <PhaseCell phase={phase} state={states[index]} />
        </li>
      ))}
    </ol>
  );
}
