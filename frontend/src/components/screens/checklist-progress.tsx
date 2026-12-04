"use client";

import { Check } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";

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
  /** 방금 다 채운 시기. 그 막대에 빛이 한 번 지나간다 (체크리스트 화면) */
  shinePhase?: ChecklistPhaseProgress["phase"] | null;
};

/**
 * 시기 한 칸: 진행 막대 + 이름·완료 수. 다 끝낸 시기는 초록, 지금 할 차례는 주황 글씨.
 * shine: 방금 다 채운 시기면 막대 위로 빛이 한 번 지나간다. mark: 다 끝낸 시기 이름 앞에 체크 표시
 */
function PhaseCell({
  phase,
  state,
  shine = false,
  mark = false,
}: {
  phase: ChecklistPhaseProgress;
  state: PhaseState;
  shine?: boolean;
  mark?: boolean;
}) {
  const fill = phase.total ? Math.round((phase.done / phase.total) * 100) : 0;
  return (
    <>
      <span data-phase-bar={phase.phase} className="relative block h-1.5 overflow-hidden rounded-full bg-muted">
        <span
          className={cn(
            "block h-full rounded-full transition-[width] duration-700 ease-out",
            state === "done" ? "bg-success-500" : "bg-primary",
          )}
          style={{ width: `${fill}%` }}
        />
        {shine && (
          <motion.span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-card/90 to-transparent"
            initial={{ x: "-100%" }}
            animate={{ x: "220%" }}
            transition={{ duration: 0.9, ease: "easeInOut", delay: 0.35 }}
          />
        )}
      </span>
      <span className="flex items-baseline justify-between gap-1 text-[11px] leading-tight">
        <span
          className={cn(
            "flex min-w-0 items-center gap-0.5 font-bold",
            state === "current" ? "text-primary" : state === "done" ? "text-success-700" : "text-ink-400",
          )}
        >
          {mark && state === "done" && <Check className="size-3 shrink-0" strokeWidth={3} aria-hidden="true" />}
          <span className="truncate">{phase.phase}</span>
        </span>
        <span className="shrink-0 text-ink-400 tabular-nums">
          {phase.done}/{phase.total}
        </span>
      </span>
    </>
  );
}

/** 시기별 진행 막대 (계약 전 → 영업신고 전 → 개업 전후) */
export function PhaseTrack({ phases, activeIndex, onSelect, shinePhase = null }: TrackProps) {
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
              <PhaseCell phase={phase} state={states[index]} shine={shinePhase === phase.phase} mark />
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

/** 떠 있는 막대를 띄울 때 본래 막대에 맞춘 자리 */
type FloatBox = { left: number; width: number };

/**
 * 스크롤해서 본래 시기 막대([data-phase-track-anchor])가 위로 가려지면 같은 모양의 막대를 화면 위쪽에 띄워 따라오게 한다.
 * 체크리스트 목록([data-checklist-list])이 끝나면 다시 숨긴다. 본래 막대는 제자리에 그대로 둔다.
 * 숨겨도 자리는 지켜(투명만) 별빛이 날아갈 곳([data-floating-track] [data-phase-bar])을 잴 수 있다
 */
export function FloatingPhaseTrack(props: TrackProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<FloatBox | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const element = ref.current;
      const anchor = document.querySelector("[data-phase-track-anchor]");
      if (!element || !anchor) return;
      const top = Number.parseFloat(getComputedStyle(element).top) || 0;
      const rect = anchor.getBoundingClientRect();
      const list = document.querySelector("[data-checklist-list]")?.getBoundingClientRect();
      const show = rect.bottom < top && (!list || list.bottom > top + 96);
      setVisible(show);
      setBox((prev) =>
        prev && prev.left === rect.left && prev.width === rect.width ? prev : { left: rect.left, width: rect.width },
      );
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div
      ref={ref}
      data-floating-track=""
      data-visible={visible}
      aria-hidden={!visible}
      inert={!visible}
      className={cn("fixed top-[var(--sticky-top)] z-30", !visible && "pointer-events-none")}
      style={box ? { left: box.left - 6, width: box.width + 12 } : { left: 0, width: 0 }}
    >
      <motion.div
        className="rounded-2xl border border-border bg-secondary/95 p-1.5 shadow-lifted backdrop-blur-xl"
        initial={false}
        animate={visible ? { opacity: 1, y: 0 } : { opacity: 0, y: -8 }}
        transition={{ duration: 0.2, ease: "easeOut" }}
      >
        <PhaseTrack {...props} />
      </motion.div>
    </div>
  );
}
