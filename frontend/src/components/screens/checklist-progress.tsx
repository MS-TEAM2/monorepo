"use client";

import { Check } from "lucide-react";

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

/** 링 두께(px). 마스크로 가운데를 뚫어 링 모양을 만든다 */
const RING_WIDTH = 6;
/**
 * 링 모양 마스크. 안쪽·바깥쪽 경계를 칼같이 끊으면 브라우저가 부드럽게 그리지 못해 계단처럼 보인다.
 * 경계마다 1px 동안 서서히 바뀌게 해 매끄럽게 한다(마스크는 투명도만 보므로 색은 아무 토큰이나 된다)
 */
const RING_MASK = [
  "radial-gradient(farthest-side",
  `transparent calc(100% - ${RING_WIDTH + 0.5}px)`,
  `var(--foreground) calc(100% - ${RING_WIDTH - 0.5}px)`,
  "var(--foreground) calc(100% - 1px)",
  "transparent 100%)",
].join(", ");

/** 끝으로 갈수록 흐려지는 구간의 길이(바퀴 단위). 진행이 짧으면 그 절반만 흐리게 한다 */
export function ringFade(percent: number): { solid: number; end: number } {
  const end = Math.min(Math.max(percent, 0), 100) / 100;
  return { solid: Math.max(0, end - Math.min(0.2, end / 2)), end };
}

/**
 * 진행률 링. 가운데에 %를 쓴다. 색은 토큰 단색(주황)이고, 진행 중에는 링 끝부분만 서서히 흐려진다.
 * 시작점(위)은 동그란 점으로 마감한다. 모두 끝내면 끊김 없는 초록 링이 된다.
 */
export function ProgressRing({ percent, complete }: { percent: number; complete: boolean }) {
  const { solid, end } = ringFade(percent);
  const color = complete ? "var(--success-500)" : "var(--primary)";
  const arc = complete
    ? color
    : `conic-gradient(${color} 0turn, ${color} ${solid}turn, transparent ${end}turn, transparent 1turn)`;
  return (
    <span className="relative flex size-16 shrink-0 items-center justify-center">
      <span aria-hidden="true" className="absolute inset-0 rounded-full bg-muted" style={{ mask: RING_MASK }} />
      {end > 0 && (
        <>
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-full"
            style={{ background: arc, mask: RING_MASK }}
          />
          {!complete && (
            <span
              aria-hidden="true"
              className="absolute top-0 left-1/2 -translate-x-1/2 rounded-full"
              style={{ width: RING_WIDTH, height: RING_WIDTH, background: color }}
            />
          )}
        </>
      )}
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
