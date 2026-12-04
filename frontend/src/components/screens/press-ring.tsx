"use client";

import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { useEffect, useId } from "react";

/** 원의 반지름(viewBox 48 기준). 게이지가 차오르는 그릇이다 */
const R = 18;

/**
 * 지도를 길게 누르는 동안 누른 자리에 그리는 게이지.
 * 실선 원 안에서 주황 면이 가운데부터 둘레까지 퍼지며 차오르고, 둘레에 닿으면 반경이 옮겨진다.
 * - 면은 가운데가 진하고 바깥으로 갈수록 옅어지는 방사 그라데이션이라 빛이 번지듯 깊이감이 있다
 * - 면의 앞선(가장자리)에 얇은 선이 함께 퍼져 지금 어디까지 찼는지 또렷하게 읽힌다
 * - 바깥 테두리는 처음엔 옅다가 다 찰수록 진해져 "곧 된다"는 느낌을 준다
 * - 값 하나(progress 0→1)가 모두를 움직인다. 일정한 속도라 linear, 나타날 때는 스프링, 사라질 때는 짧게
 */
export function PressRing({ x, y, duration }: { x: number; y: number; duration: number }) {
  const reduceMotion = useReducedMotion();
  const gradientId = `press-ring-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const progress = useMotionValue(0);
  useEffect(() => {
    const controls = animate(progress, 1, { duration, ease: "linear" });
    return () => controls.stop();
  }, [progress, duration]);

  const fillScale = useTransform(progress, [0, 1], [0.08, 1]);
  // 앞선은 둘레에 닿을 즈음 테두리와 겹치므로 그때 흐려 사라진다
  const edgeOpacity = useTransform(progress, [0, 0.1, 0.85, 1], [0, 0.9, 0.9, 0]);
  const outlineOpacity = useTransform(progress, [0, 0.7, 1], [0.35, 0.55, 1]);

  return (
    <motion.div
      aria-hidden="true"
      className="pointer-events-none absolute z-10 size-12 -translate-x-1/2 -translate-y-1/2 app:size-28"
      style={{ left: x, top: y }}
      initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: reduceMotion ? 1 : 0.85, transition: { duration: 0.12, ease: "easeIn" } }}
      transition={{ type: "spring", stiffness: 520, damping: 32 }}
    >
      <svg viewBox="0 0 48 48" className="size-full overflow-visible drop-shadow-md">
        <defs>
          <radialGradient id={gradientId}>
            <stop offset="0" stopColor="var(--brand)" stopOpacity="0.5" />
            <stop offset="0.7" stopColor="var(--brand)" stopOpacity="0.28" />
            <stop offset="1" stopColor="var(--brand)" stopOpacity="0.18" />
          </radialGradient>
        </defs>
        {/* 빈 그릇: 지도 위에서 게이지가 읽히도록 옅은 흰 바탕 */}
        <circle cx="24" cy="24" r={R} className="fill-card" opacity="0.6" />
        {/* 가운데에서 둘레로 퍼지는 면 */}
        <motion.circle
          cx="24"
          cy="24"
          r={R}
          fill={`url(#${gradientId})`}
          style={{ scale: fillScale, transformOrigin: "24px 24px" }}
        />
        {/* 면의 앞선: 크기가 바뀌어도 선 굵기는 그대로 */}
        <motion.circle
          cx="24"
          cy="24"
          r={R}
          fill="none"
          strokeWidth="1.25"
          vectorEffect="non-scaling-stroke"
          className="stroke-brand"
          style={{ scale: fillScale, opacity: edgeOpacity, transformOrigin: "24px 24px" }}
        />
        {/* 바깥 테두리: 옅은 트랙 위에 진해지는 실선 */}
        <circle cx="24" cy="24" r={R} fill="none" strokeWidth="2" className="stroke-brand-200" />
        <motion.circle
          cx="24"
          cy="24"
          r={R}
          fill="none"
          strokeWidth="2"
          className="stroke-brand"
          style={{ opacity: outlineOpacity }}
        />
        {/* 가운데 점: 누른 자리(새 중심) */}
        <circle cx="24" cy="24" r="2.75" strokeWidth="1.5" className="fill-brand stroke-card" />
      </svg>
    </motion.div>
  );
}
