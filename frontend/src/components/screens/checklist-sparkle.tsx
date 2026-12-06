"use client";

import { motion, useAnimate, useReducedMotion } from "motion/react";
import { useEffect, useId, type ReactNode } from "react";
import { createPortal } from "react-dom";

import type { ChecklistPhase } from "@/lib/checklist/types";
import { haptic } from "@/lib/native";
import { cn } from "@/lib/utils";

/*
 * 체크리스트 고도화: 항목을 체크하면 그 자리에서 별빛이 튀어 진행 링 안으로 날아 들어가고,
 * 별이 닿는 순간 링이 차오른다. 링이 화면 밖이면 위에 떠 있는 시기 막대로 날린다.
 * 한 시기를 다 채우면 그 시기 목록에 "참 잘했어요" 도장이 비스듬히 찍힌다.
 * 움직임 줄이기 설정이면 별을 띄우지 않고 도장도 찍는 동작 없이 나타나기만 한다.
 */

export type Point = { x: number; y: number };
export type SparkleBurst = { id: number; from: Point; to: Point };

/** 한 번 체크할 때 튀는 별 수 */
const STAR_COUNT = 6;
/** 별 하나가 날아가는 시간(초)과 별 사이 출발 간격(초) */
const FLIGHT_S = 0.72;
const STAGGER_S = 0.035;
/** 첫 별이 링에 닿는 때(ms). 이때 링·숫자·시기 막대를 채운다 */
export const SPARKLE_ARRIVE_MS = 640;
/** 마지막 별까지 끝나는 때(ms). 이 뒤에 별 묶음을 지운다 */
export const SPARKLE_DONE_MS = Math.ceil((FLIGHT_S + STAGGER_S * STAR_COUNT) * 1000) + 120;

const TONES = ["fill-highlight", "fill-brand", "fill-brand-light"] as const;

/** 같은 묶음은 다시 그려도 같은 길로 날도록 id 로 정하는 0~1 값 */
function noise(seed: number): number {
  const value = Math.sin(seed * 12.9898) * 43758.5453;
  return value - Math.floor(value);
}

/** 네 갈래 반짝이 */
const STAR_PATH = "M12 0C13 7 17 11 24 12C17 13 13 17 12 24C11 17 7 13 0 12C7 11 11 7 12 0Z";

function Star({ burst, index }: { burst: SparkleBurst; index: number }) {
  const { from, to } = burst;
  const seed = burst.id * 31 + index * 7;
  // 1) 체크한 자리에서 사방으로 튄다
  const angle = (index / STAR_COUNT) * Math.PI * 2 + noise(seed) * 0.9;
  const spread = 20 + noise(seed + 1) * 20;
  const bx = from.x + Math.cos(angle) * spread;
  const by = from.y + Math.sin(angle) * spread;
  // 2) 링 쪽으로 휘어 가도록 중간 지점을 옆으로 민다. 별마다 휘는 방향이 다르다
  const bend = (index % 2 === 0 ? 1 : -1) * (0.18 + noise(seed + 2) * 0.16);
  const mx = (bx + to.x) / 2 + (to.y - by) * bend;
  const my = (by + to.y) / 2 - (to.x - bx) * bend;
  const size = 10 + noise(seed + 3) * 7;
  const delay = index * STAGGER_S;
  return (
    <motion.svg
      viewBox="0 0 24 24"
      className={cn("absolute top-0 left-0 drop-shadow-[0_0_5px_var(--highlight)]", TONES[index % TONES.length])}
      style={{ width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2 }}
      initial={{ x: from.x, y: from.y, scale: 0, opacity: 0, rotate: 0 }}
      animate={{
        x: [from.x, bx, mx, to.x],
        y: [from.y, by, my, to.y],
        scale: [0.3, 1.15, 0.9, 0.35],
        opacity: [0, 1, 1, 0],
        rotate: [0, 90, 200, 280],
      }}
      transition={{
        duration: FLIGHT_S,
        delay,
        times: [0, 0.22, 0.62, 1],
        ease: ["easeOut", "easeInOut", "easeIn"],
        // 링에 닿기 직전까지 또렷하다가 닿으면서 사라진다
        opacity: { duration: FLIGHT_S, delay, times: [0, 0.12, 0.9, 1] },
      }}
    >
      <path d={STAR_PATH} />
    </motion.svg>
  );
}

function Burst({ burst }: { burst: SparkleBurst }) {
  return (
    <>
      {/* 체크한 자리에서 퍼지는 빛 고리 */}
      <motion.span
        className="absolute top-0 left-0 -mt-5 -ml-5 size-10 rounded-full border-2 border-highlight"
        initial={{ x: burst.from.x, y: burst.from.y, scale: 0.4, opacity: 0.9 }}
        animate={{ scale: 1.6, opacity: 0 }}
        transition={{ duration: 0.45, ease: "easeOut" }}
      />
      {Array.from({ length: STAR_COUNT }, (_, index) => (
        <Star key={index} burst={burst} index={index} />
      ))}
    </>
  );
}

/** 날아가는 별들을 그리는 화면 전체 덮개. 누름은 통과시킨다 */
export function SparkleLayer({ bursts }: { bursts: readonly SparkleBurst[] }) {
  // 처음 그릴 때(정적 내보내기 포함)는 별이 없어 document 를 건드리지 않는다
  if (bursts.length === 0) return null;
  return createPortal(
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[60] overflow-hidden">
      {bursts.map((burst) => (
        <Burst key={burst.id} burst={burst} />
      ))}
    </div>,
    document.body,
  );
}

/**
 * 별이 닿을 때 링이 "통" 하고 커졌다 돌아오고 빛이 번진다. pulse 가 바뀔 때마다 한 번.
 * finale 이 바뀌면(모두 끝낸 순간) 링이 크게 튀어 오르고 초록 고리가 세 겹으로 퍼진다
 */
export function RingPop({
  pulse,
  finale = 0,
  target,
  children,
}: {
  pulse: number;
  finale?: number;
  /** 별이 날아갈 곳 이름(data-sparkle-target) */
  target: "ring";
  children: ReactNode;
}) {
  const [scope, animate] = useAnimate<HTMLSpanElement>();
  useEffect(() => {
    if (pulse === 0 || !scope.current) return;
    void animate(scope.current, { scale: [1, 1.14, 1] }, { duration: 0.42, ease: "easeOut" });
  }, [pulse, animate, scope]);
  useEffect(() => {
    if (finale === 0 || !scope.current) return;
    void animate(scope.current, { scale: [1, 1.32, 0.94, 1.06, 1] }, { duration: 0.9, ease: "easeOut" });
  }, [finale, animate, scope]);
  return (
    <span ref={scope} data-sparkle-target={target} className="relative flex shrink-0 items-center justify-center">
      {pulse > 0 && (
        <motion.span
          key={pulse}
          aria-hidden="true"
          className="absolute inset-0 rounded-full bg-highlight/50"
          initial={{ scale: 0.7, opacity: 0.9 }}
          animate={{ scale: 1.55, opacity: 0 }}
          transition={{ duration: 0.6, ease: "easeOut" }}
        />
      )}
      {finale > 0 &&
        [0, 0.18, 0.36].map((delay) => (
          <motion.span
            key={`${finale}-${delay}`}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-full border-[3px] border-success-500"
            initial={{ scale: 1, opacity: 0.85 }}
            animate={{ scale: 2.2, opacity: 0 }}
            transition={{ duration: 1.1, delay, ease: "easeOut" }}
          />
        ))}
      {children}
    </span>
  );
}

/** 요소의 가운데 좌표(화면 기준) */
export function centerOf(element: Element): Point {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/** 도장이 종이에 닿는 때(초). 이때 잉크가 번지고 목록이 살짝 흔들린다 */
export const STAMP_IMPACT_S = 0.28;
const STAMP_S = 0.56;

/**
 * 한 시기를 다 채우면 그 시기 목록 오른쪽 위에 찍히는 "참 잘했어요" 도장. 비스듬히(-14도) 찍힌다.
 * stamping: 방금 다 채웠으면 위에서 크게 내려와 "쾅" 찍힌다. 아니면(이미 끝낸 시기를 다시 볼 때) 찍힌 채로 보인다.
 * 테두리가 살짝 거친 잉크 느낌은 SVG 번짐 필터로 낸다. 누름은 통과시킨다
 */
export function PhaseStamp({ phase, stamping }: { phase: ChecklistPhase; stamping: boolean }) {
  const reduceMotion = useReducedMotion();
  const filterId = `stamp-ink-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const slam = stamping && !reduceMotion;
  useEffect(() => {
    if (!stamping) return;
    const timer = setTimeout(() => haptic("medium"), reduceMotion ? 0 : STAMP_IMPACT_S * 1000);
    return () => clearTimeout(timer);
  }, [stamping, reduceMotion]);
  return (
    <motion.div
      aria-label={`${phase} 단계 완료, 참 잘했어요`}
      role="img"
      className="pointer-events-none absolute -top-5 right-1 z-10 size-24 text-destructive mix-blend-multiply"
      initial={slam ? { scale: 2.6, opacity: 0, rotate: -4, y: -24 } : stamping ? { opacity: 0, rotate: -14 } : false}
      animate={
        slam
          ? { scale: [2.6, 0.9, 1.06, 1], opacity: [0, 1, 0.92, 0.9], rotate: [-4, -16, -13, -14], y: [-24, 0, 0, 0] }
          : { scale: 1, opacity: 0.9, rotate: -14, y: 0 }
      }
      exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.2 } }}
      transition={
        slam
          ? { duration: STAMP_S, times: [0, STAMP_IMPACT_S / STAMP_S, 0.75, 1], ease: ["easeIn", "easeOut", "easeOut"] }
          : { duration: 0.25 }
      }
    >
      {/* 찍히는 순간 잉크가 둥글게 번진다 */}
      {slam && (
        <motion.span
          aria-hidden="true"
          className="absolute inset-0 rounded-full border-4 border-destructive/40"
          initial={{ scale: 0.9, opacity: 0 }}
          animate={{ scale: [0.9, 0.9, 1.5], opacity: [0, 0.8, 0] }}
          transition={{ duration: 0.5, delay: STAMP_IMPACT_S - 0.02, times: [0, 0.05, 1], ease: "easeOut" }}
        />
      )}
      <svg viewBox="0 0 100 100" className="size-full overflow-visible" aria-hidden="true">
        <defs>
          <filter id={filterId}>
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3" />
            <feDisplacementMap in="SourceGraphic" scale="2.2" />
          </filter>
        </defs>
        <g filter={`url(#${filterId})`} fill="currentColor" stroke="currentColor">
          <circle cx="50" cy="50" r="46" fill="none" strokeWidth="4" />
          <circle cx="50" cy="50" r="39.5" fill="none" strokeWidth="1.4" />
          <text x="50" y="35" textAnchor="middle" fontSize="10" fontWeight="800" stroke="none">
            {phase}
          </text>
          <text x="50" y="58" textAnchor="middle" fontSize="15" fontWeight="900" stroke="none" letterSpacing="-0.5">
            참 잘했어요
          </text>
          <text x="50" y="74" textAnchor="middle" fontSize="9" stroke="none" letterSpacing="3">
            ★★★
          </text>
        </g>
      </svg>
    </motion.div>
  );
}
