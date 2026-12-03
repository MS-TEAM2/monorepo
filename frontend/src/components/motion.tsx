"use client";

import { useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * 공통 움직임. 새 라이브러리 없이 Framer Motion의 느낌(스프링 곡선, 차례로 등장, 숫자 올라가기)을 CSS로 낸다.
 * 기기에서 "동작 줄이기"를 켜면 움직이지 않고 바로 최종 상태를 보여 준다.
 * 첫 렌더는 서버와 브라우저가 같아야 하므로 동작 줄이기 여부와 상관없이 처음 상태로 그리고, 마운트 뒤에 바꾼다.
 */
export const SPRING_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void): () => void {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/**
 * 동작 줄이기 여부. `motion/react` 의 useReducedMotion 대신 쓴다. 그 훅은 첫 렌더부터 브라우저 값을 읽어
 * 서버 HTML(항상 false)과 달라진다(React #418). 이 훅은 서버와 하이드레이션 첫 렌더에서 false 를 돌려주고,
 * 그 직후 브라우저 값으로 다시 그린다. 설정을 바꾸면 따라 바뀐다.
 */
export function useReducedMotionSafe(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion, () => false);
}

type FrameApi = {
  request: (callback: (now: number) => void) => number;
  cancel: (frame: number) => void;
};

const browserFrames: FrameApi = {
  request: (callback) => requestAnimationFrame(callback),
  cancel: (frame) => cancelAnimationFrame(frame),
};

/**
 * 마운트 뒤 처음 상태에서 최종 상태로 넘긴다. 다음 프레임에 entered 를 true 로 바꾸고, 그만둘 함수를 돌려준다.
 * 동작 줄이기여도 같다: 바뀌는 순간 `[data-motion]` 의 transition 이 꺼져 있어(globals.css) 움직이지 않고 바로 최종 상태가 된다.
 */
export function startEnter(setEntered: (entered: boolean) => void, frames: FrameApi = browserFrames): () => void {
  const frame = frames.request(() => setEntered(true));
  return () => frames.cancel(frame);
}

/**
 * 0에서 target 까지 숫자를 올린다. 매 프레임 setValue 를 부르고, 그만둘 함수를 돌려준다.
 * 동작 줄이기면 올리지 않고 다음 프레임에 바로 target 을 보여 준다.
 */
export function startCountUp(
  target: number,
  { delay = 0, duration = 900, reduced }: { delay?: number; duration?: number; reduced: boolean },
  setValue: (value: number) => void,
  frames: FrameApi = browserFrames,
): () => void {
  if (reduced) {
    const frame = frames.request(() => setValue(target));
    return () => frames.cancel(frame);
  }
  let frame = 0;
  let start: number | null = null;
  const tick = (now: number) => {
    if (start === null) start = now + delay;
    const t = Math.min(1, Math.max(0, (now - start) / duration));
    setValue(target * (1 - Math.pow(1 - t, 4)));
    if (t < 1) frame = frames.request(tick);
  };
  frame = frames.request(tick);
  return () => frames.cancel(frame);
}

/**
 * 마운트 다음 프레임에 true가 된다. 처음 상태에서 최종 상태로 transition을 걸 때 쓴다.
 * 첫 렌더는 서버(정적 HTML)와 같도록 항상 false 다. 동작 줄이기는 마운트 뒤에만 읽는다(React #418 방지, SCRUM-329).
 * 움직이는 요소에는 `data-motion` 을 붙여 동작 줄이기일 때 transition 을 끈다.
 */
export function useEntered(): boolean {
  const [entered, setEntered] = useState(false);
  useEffect(() => startEnter(setEntered), []);
  return entered;
}

/** 0에서 target까지 숫자를 올린다. 첫 렌더는 서버와 같도록 항상 0이고, 동작 줄이기면 마운트 뒤 바로 target 이 된다. */
export function useCountUp(target: number, { delay = 0, duration = 900 } = {}): number {
  const [value, setValue] = useState(0);
  useEffect(
    () => startCountUp(target, { delay, duration, reduced: prefersReducedMotion() }, setValue),
    [target, delay, duration],
  );
  return value;
}

/** transition 스타일을 만든다. */
export function springTransition(property: string, ms = 600, delay = 0): CSSProperties {
  return {
    transitionProperty: property,
    transitionDuration: `${ms}ms`,
    transitionTimingFunction: SPRING_EASE,
    transitionDelay: `${delay}ms`,
  };
}

/** 아래에서 살짝 올라오며 나타난다. 목록에서는 index × 간격으로 delay를 주면 차례로 등장한다. */
export function Reveal({
  children,
  delay = 0,
  className,
  as: Tag = "div",
  dataset,
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
  as?: "div" | "li" | "section" | "article";
  /** data-* 속성. 키는 `data-` 를 뺀 이름이다 (예: { "term-keys": "rent" } → data-term-keys) */
  dataset?: Record<string, string>;
}) {
  const entered = useEntered();
  const dataAttributes = Object.fromEntries(
    Object.entries(dataset ?? {}).map(([key, value]) => [`data-${key}`, value]),
  );
  return (
    <Tag
      {...dataAttributes}
      data-motion=""
      className={cn(entered ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0", className)}
      style={springTransition("opacity, transform", 500, delay)}
    >
      {children}
    </Tag>
  );
}
