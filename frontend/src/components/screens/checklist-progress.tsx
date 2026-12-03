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

const RADIUS = 24;
const STROKE = 5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** 끝부분을 흐리게 할 조각 수. 많을수록 매끄럽다 */
const FADE_STEPS = 12;
/** 조각 사이 이음매가 비쳐 보이지 않게 살짝 겹친다(SVG 단위) */
const FADE_OVERLAP = 0.2;
/** 바뀔 때 부드럽게 따라간다. 움직임 줄이기 설정이면 바로 바뀐다 */
const RING_MOTION =
  "motion-safe:transition-[stroke-dasharray,transform,stroke,opacity] motion-safe:duration-700 motion-safe:ease-out";

/**
 * 링에서 진하게 칠할 곳(solid)과 끝(end). 바퀴 단위(0~1).
 * solid 부터 end 까지 흐려진다. 흐려지는 길이는 최대 0.2바퀴, 진행이 짧으면 그 절반. 모두 끝내면 흐리지 않는다
 */
export function ringFade(percent: number, complete = false): { solid: number; end: number } {
  const end = Math.min(Math.max(percent, 0), 100) / 100;
  const fade = complete ? 0 : Math.min(0.2, end / 2);
  return { solid: end - fade, end };
}

/**
 * 진행률 링. 가운데에 %를 쓴다. 토큰 단색(주황)이고 진행 중에는 끝부분만 서서히 흐려진다. 모두 끝내면 초록 링.
 * SVG 선으로 그려 가장자리가 매끄럽고, 체크할 때 링이 부드럽게 늘어난다.
 * 흐려지는 끝은 투명도가 줄어드는 짧은 조각을 이어 붙여 만들고, 진한 부분과 같은 속도로 따라 움직인다.
 * 시작점(위)은 동그란 점으로 마감한다.
 */
export function ProgressRing({ percent, complete }: { percent: number; complete: boolean }) {
  const { solid, end } = ringFade(percent, complete);
  const step = (end - solid) / FADE_STEPS;
  const tone = complete ? "stroke-success-500 fill-success-500" : "stroke-primary fill-primary";
  const arc = { cx: 28, cy: 28, r: RADIUS, fill: "none", strokeWidth: STROKE } as const;
  return (
    <span className="relative flex size-16 shrink-0 items-center justify-center">
      <svg viewBox="0 0 56 56" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
        <circle {...arc} className="stroke-muted" />
        <circle
          {...arc}
          className={cn(tone, "fill-none", RING_MOTION)}
          style={{ strokeDasharray: `${solid * CIRCUMFERENCE} ${CIRCUMFERENCE}` }}
        />
        {Array.from({ length: FADE_STEPS }, (_, index) => (
          <circle
            key={index}
            {...arc}
            data-ring-fade=""
            className={cn(tone, "fill-none", RING_MOTION)}
            style={{
              strokeDasharray: `${step * CIRCUMFERENCE + (index < FADE_STEPS - 1 ? FADE_OVERLAP : 0)} ${CIRCUMFERENCE}`,
              transform: `rotate(${(solid + step * index) * 360}deg)`,
              transformOrigin: "28px 28px",
              opacity: 1 - (index + 0.5) / FADE_STEPS,
            }}
          />
        ))}
        {/* 시작점의 둥근 마감. 0% 면 숨긴다 */}
        <circle
          cx={28 + RADIUS}
          cy={28}
          r={STROKE / 2}
          className={cn(tone, "stroke-0", RING_MOTION)}
          style={{ opacity: end > 0 ? 1 : 0 }}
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
