"use client";

import { ChevronRight, Pointer } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  COACH_SCROLL_EDGE,
  coachScrollBlock,
  padRect,
  placeCard,
  type CoachStep,
  type Rect,
  type Size,
} from "@/lib/coach-marks";
import { lockPageScroll } from "@/lib/scroll-lock";
import { cn } from "@/lib/utils";

/** 짚는 요소 둘레 여백(px) */
const PAD = 6;
const EASE = [0.22, 1, 0.36, 1] as const;
const SPRING = { type: "spring", stiffness: 280, damping: 32, mass: 0.9 } as const;
/** 요소가 나타나길 기다리는 기본 시간(ms). 예시로 따라 하기에서 화면이 바뀌는 동안 쓴다 */
const DEFAULT_WAIT_MS = 2500;

/** 화면에 보이는 `data-coach` 요소. 같은 이름이 여럿이면(웹·앱 모양 겹침) 보이는 것을 고른다 */
function findTarget(id: string | null): HTMLElement | null {
  if (id === null) return null;
  // `field:이름` 은 입력 칸(NumberField 의 data-field)을, 나머지는 data-coach 를 찾는다
  const selector = id.startsWith("field:") ? `[data-field="${id.slice(6)}"]` : `[data-coach="${id}"]`;
  for (const el of document.querySelectorAll<HTMLElement>(selector)) {
    const box = el.getBoundingClientRect();
    if (box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== "hidden") return el;
  }
  return null;
}

/** 투어가 화면 위에 덮는 요소 표시. 요소가 가려졌는지 볼 때 투어 자신은 빼고 본다 */
const OVERLAY_ATTR = "data-coach-overlay";

/** 요소 가운데를 누르면 다른 요소(하단에 붙은 버튼 등)가 눌리는지 */
function isCovered(el: HTMLElement, box: DOMRect): boolean {
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  if (y < 0 || y > window.innerHeight) return false;
  const hit = document.elementsFromPoint(x, y).find((node) => !node.closest(`[${OVERLAY_ATTR}]`));
  return hit !== undefined && !el.contains(hit);
}

function viewportSize(): Size {
  return { width: window.innerWidth, height: window.innerHeight };
}

function sameRect(a: Rect | null, b: Rect): boolean {
  return (
    a !== null &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}

type TourProps = {
  steps: readonly CoachStep[];
  startIndex?: number;
  /** 지금 단계가 바뀔 때(직접 눌러서 넘어간 경우 포함). 화면 이동 전에 동기로 불린다 */
  onStepChange?: (index: number) => void;
  onFinish: () => void;
  onSkip: () => void;
  /** 짚을 요소가 하나도 화면에 없을 때 */
  onEmpty: () => void;
};

/**
 * 화면을 오가며 따라 해 보는 투어(예시로 따라 해보기). 짚는 요소만 밝히고 나머지는 어둡게 한다.
 * - 밝은 영역은 다음 요소로 스프링처럼 부드럽게 옮겨 가고, 설명 카드는 따라 움직이며 내용이 바뀐다.
 * - 단계마다 요소가 나타나길 기다렸다가(waitMs) 없으면 그 단계를 건너뛴다. 화면이 바뀌는 동안에도 끊기지 않는다.
 * - advance:"click" 단계는 밝은 영역을 뚫어 두어 사용자가 실제 버튼을 직접 누르게 한다. 누르면 다음 단계로 간다.
 * - 스크롤·크기 변화·창이 움직이는 중에도 요소를 따라간다(매 프레임 위치를 읽는다). 요소가 화면 밖이면 보이게 스크롤한다.
 * - 어두운 바탕을 눌러도 아무 일도 없다(실수로 닫히지 않게). `그만 보기`·Esc 로 닫는다.
 * - 떠 있는 동안 페이지 스크롤을 잠근다. 밝힌 버튼은 누를 수 있지만 끌어서 화면을 움직일 수는 없다.
 * - 동작 줄이기면 이동·떠오르는 움직임 없이 바로 바뀐다.
 */
export function CoachTour({ steps, startIndex = 0, onStepChange, onFinish, onSkip, onEmpty }: TourProps) {
  const reduce = useReducedMotion() ?? false;
  const titleId = useId();
  // 단계를 미리 거르지 않는다(화면이 바뀌며 요소가 나타난다). 본문 글자가 바뀌어도 따라가도록 매번 읽는다
  const available = steps;

  const [index, setIndex] = useState(Math.min(startIndex, Math.max(0, available.length - 1)));
  const [rect, setRect] = useState<Rect | null>(null);
  const [ready, setReady] = useState(false);
  const [radius, setRadius] = useState(14);
  const [viewport, setViewport] = useState<Size>({ width: 390, height: 844 });
  const [card, setCard] = useState<Size>({ width: 320, height: 190 });
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);
  // 가장 최근 콜백을 쓰도록 ref 에 둔다(콜백이 바뀔 때마다 효과를 다시 돌리지 않는다)
  const latest = useRef({ onStepChange, onFinish, onEmpty });
  useEffect(() => {
    latest.current = { onStepChange, onFinish, onEmpty };
  });

  // 투어가 떠 있는 동안 페이지를 끌거나 휠을 굴려도 움직이지 않게 잠근다. 요소로 데려가는 스크롤(scrollIntoView)은 그대로 된다.
  // 마치기·그만 보기·Esc·다른 화면으로 나가기 모두 투어가 사라지며 풀린다
  useEffect(() => lockPageScroll(document), []);

  // 짚을 요소가 하나도 없으면 바로 닫는다
  useEffect(() => {
    if (available.length === 0) latest.current.onEmpty();
  }, [available.length]);

  const step = available[index] ?? null;
  const total = available.length;
  const last = index === total - 1;
  const interactive = step?.advance === "click";

  // 열기 전에 있던 곳으로 초점을 돌려주기 위해 기억해 둔다
  useEffect(() => {
    opener.current = document.activeElement;
    return () => {
      if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
    };
  }, []);

  /** 다음 단계로. 마지막이면 끝낸다. 화면을 옮기기 전에 단계 번호를 먼저 알려 이어서 시작할 수 있게 한다 */
  const advanceTo = (next: number) => {
    if (next >= total) {
      latest.current.onFinish();
      return;
    }
    const clamped = Math.max(0, next);
    latest.current.onStepChange?.(clamped);
    setReady(false);
    setIndex(clamped);
  };
  const advanceRef = useRef(advanceTo);
  useEffect(() => {
    advanceRef.current = advanceTo;
  });

  // 짚는 요소를 따라간다: 보이게 스크롤한 뒤 매 프레임 위치를 읽어 움직임·스크롤·크기 변화를 따른다.
  // 요소가 나타나길 waitMs 동안 기다렸다가 없으면 이 단계를 건너뛴다
  useEffect(() => {
    if (!step) return;
    const startedAt = performance.now();
    const waitMs = step.waitMs ?? DEFAULT_WAIT_MS;
    let scrolled = false;
    let frame = 0;
    const tick = () => {
      const el = findTarget(step.target);
      if (step.target === null) {
        setReady(true);
      } else if (el) {
        if (!scrolled) {
          scrolled = true;
          const box = el.getBoundingClientRect();
          const block = coachScrollBlock(box, viewportSize().height, { covered: isCovered(el, box) });
          if (block) {
            // 긴 요소는 위쪽 여백을 남기고 맞춘다(scroll-margin 은 scrollIntoView 를 부를 때만 읽힌다)
            const margin = el.style.scrollMarginTop;
            if (block === "start") el.style.scrollMarginTop = `${COACH_SCROLL_EDGE}px`;
            el.scrollIntoView({ block, inline: "nearest", behavior: reduce ? "auto" : "smooth" });
            el.style.scrollMarginTop = margin;
          }
        }
        const box = el.getBoundingClientRect();
        const next = { top: box.top, left: box.left, width: box.width, height: box.height };
        setRect((prev) => (sameRect(prev, next) ? prev : next));
        const corner = parseFloat(getComputedStyle(el).borderTopLeftRadius);
        setRadius((prev) => {
          const value = Number.isFinite(corner)
            ? Math.min(corner + PAD, Math.max(8, Math.min(box.width, box.height) / 2 + PAD))
            : 14;
          return Math.abs(prev - value) < 0.5 ? prev : value;
        });
        setReady(true);
      } else if (performance.now() - startedAt > waitMs) {
        // 기다려도 나타나지 않으면 이 단계는 건너뛴다
        advanceRef.current(index + 1);
        return;
      }
      const size = viewportSize();
      setViewport((prev) => (prev.width === size.width && prev.height === size.height ? prev : size));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
    // index 는 step 과 함께 바뀐다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, reduce]);

  // 직접 눌러 보는 단계: 밝은 영역 안의 실제 버튼을 누르면 다음 단계로 간다. 누름을 막지 않으므로 버튼의 원래 동작도 함께 일어난다
  useEffect(() => {
    if (!step || step.advance !== "click" || !ready) return;
    const el = findTarget(step.target);
    if (!el) return;
    const onClick = () => advanceRef.current(index + 1);
    el.addEventListener("click", onClick, { capture: true, once: true });
    return () => el.removeEventListener("click", onClick, { capture: true });
    // index 는 step 과 함께 바뀐다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, ready]);

  // 설명 카드 크기를 재서 위치 계산에 쓴다(내용 길이에 따라 달라진다)
  const hasRect = rect !== null && ready;
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const next = { width: el.offsetWidth, height: el.offsetHeight };
    setCard((prev) => (prev.width === next.width && prev.height === next.height ? prev : next));
  }, [step, hasRect, ready]);

  // 단계가 바뀔 때마다 주 버튼으로 초점을 옮겨 키보드·화면 낭독기가 이어서 쓸 수 있게 한다
  useEffect(() => {
    if (step && ready) nextRef.current?.focus({ preventScroll: true });
  }, [step, ready]);

  const next = () => (last ? latest.current.onFinish() : advanceTo(index + 1));

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onSkip();
    } else if (event.key === "ArrowRight" && !interactive) {
      event.preventDefault();
      next();
    } else if (event.key === "Tab") {
      // 초점이 말풍선 밖으로 나가지 않게 가둔다
      const buttons = [...(cardRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
      if (buttons.length === 0) return;
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const to = event.shiftKey ? (at <= 0 ? buttons.length - 1 : at - 1) : at === buttons.length - 1 ? 0 : at + 1;
      event.preventDefault();
      buttons[to]?.focus({ preventScroll: true });
    }
  };

  if (typeof document === "undefined") return null;

  // 요소를 찾는 동안은 어둡게만 덮어 아래 화면을 누르지 못하게 한다
  if (!step || !ready) {
    return createPortal(
      <div
        aria-hidden="true"
        data-coach-overlay=""
        className="fixed inset-0 z-[80] touch-none"
        onKeyDown={onKeyDown}
      />,
      document.body,
    );
  }

  const centered = step.target === null || rect === null;
  const spot = centered || !rect ? null : padRect(rect, PAD, viewport);
  const cardWidth = Math.min(320, viewport.width - 24);
  const placed = spot
    ? placeCard({ target: spot, viewport, card: { width: cardWidth, height: card.height }, placement: step.placement })
    : {
        top: Math.max(12, (viewport.height - card.height) / 2),
        left: Math.max(12, (viewport.width - cardWidth) / 2),
        side: "inside" as const,
        arrowLeft: 0,
      };

  const blockerClass = "pointer-events-auto fixed touch-none";

  return createPortal(
    <div
      data-coach-overlay=""
      className="pointer-events-none fixed inset-0 z-[80] select-none"
      onKeyDown={onKeyDown}
      // 어두운 바탕 위의 누름은 아래 화면에 닿지 않게 막는다
      onPointerDown={(event) => event.stopPropagation()}
    >
      {/* 누름 막이: 직접 눌러 보는 단계는 밝은 영역만 뚫어 두고, 그 밖은 모두 막는다 */}
      {interactive && spot ? (
        <>
          <div aria-hidden="true" className={blockerClass} style={{ top: 0, left: 0, right: 0, height: spot.top }} />
          <div
            aria-hidden="true"
            className={blockerClass}
            style={{ top: spot.top + spot.height, left: 0, right: 0, bottom: 0 }}
          />
          <div
            aria-hidden="true"
            className={blockerClass}
            style={{ top: spot.top, left: 0, width: spot.left, height: spot.height }}
          />
          <div
            aria-hidden="true"
            className={blockerClass}
            style={{ top: spot.top, left: spot.left + spot.width, right: 0, height: spot.height }}
          />
        </>
      ) : (
        <div aria-hidden="true" className={cn(blockerClass, "inset-0")} />
      )}

      {/* 밝은 영역: 둘레를 아주 큰 그림자로 어둡게 칠한다. 위치·크기가 스프링으로 옮겨 가 부드럽게 다음 요소를 비춘다 */}
      {spot ? (
        <motion.div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-[var(--coach-r)]"
          style={
            {
              "--coach-r": `${radius}px`,
              boxShadow: "0 0 0 100vmax color-mix(in oklab, var(--scrim) 62%, transparent)",
            } as React.CSSProperties
          }
          initial={{ top: spot.top, left: spot.left, width: spot.width, height: spot.height, opacity: 0 }}
          animate={{ top: spot.top, left: spot.left, width: spot.width, height: spot.height, opacity: 1 }}
          transition={reduce ? { duration: 0 } : { ...SPRING, opacity: { duration: 0.25 } }}
        >
          <span
            className={cn(
              "absolute inset-0 rounded-[inherit] ring-2 ring-primary/80",
              !reduce && "animate-[coach-pulse_1.9s_ease-out_infinite]",
              // 직접 눌러야 하는 버튼은 테두리를 더 굵고 선명하게 한다
              interactive && "ring-[3px] ring-primary",
            )}
          />
          {/* 직접 누를 버튼: 버튼 가운데에서 바깥으로 파동이 번져 `여기를 눌러요`를 알린다 */}
          {interactive && !reduce && (
            <>
              <span
                aria-hidden="true"
                className="absolute inset-0 rounded-[inherit] border-2 border-primary animate-[coach-ripple_1.7s_ease-out_infinite]"
              />
              <span
                aria-hidden="true"
                className="absolute inset-0 rounded-[inherit] border-2 border-primary animate-[coach-ripple_1.7s_ease-out_0.85s_infinite]"
              />
            </>
          )}
        </motion.div>
      ) : (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0"
          style={{ background: "color-mix(in oklab, var(--scrim) 62%, transparent)" }}
        />
      )}

      {/* 누르는 손가락: 버튼 위에서 톡 누르는 동작을 되풀이한다. 가려지지 않게 버튼 오른쪽 아래 모서리에 걸친다 */}
      {interactive && spot && (
        <motion.div
          aria-hidden="true"
          className="pointer-events-none fixed z-10 text-primary drop-shadow-[0_2px_3px_rgb(0_0_0/0.35)]"
          style={
            spot.height > 110
              ? // 카드처럼 큰 항목은 글을 가리지 않게 왼쪽 위(체크 표시가 있는 쪽)에 둔다
                { left: spot.left + 30, top: spot.top + 30 }
              : {
                  left: Math.min(viewport.width - 44, spot.left + spot.width * 0.62),
                  top: spot.top + spot.height * 0.52,
                }
          }
          initial={{ opacity: 0, scale: 0.6 }}
          animate={
            reduce ? { opacity: 1, scale: 1 } : { opacity: 1, scale: [1, 0.86, 1], x: [0, -5, 0], y: [0, -7, 0] }
          }
          transition={
            reduce
              ? { duration: 0 }
              : {
                  opacity: { duration: 0.3, delay: 0.25 },
                  default: { duration: 1.1, repeat: Infinity, ease: "easeInOut", delay: 0.4 },
                }
          }
        >
          <Pointer className="size-9 fill-card stroke-[2.2]" aria-hidden="true" />
        </motion.div>
      )}

      <motion.div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-coach="tour"
        className="pointer-events-auto fixed rounded-2xl border border-border bg-card p-4 shadow-lifted"
        style={{ width: cardWidth }}
        initial={{ top: placed.top, left: placed.left, opacity: 0, scale: reduce ? 1 : 0.94 }}
        animate={{ top: placed.top, left: placed.left, opacity: 1, scale: 1 }}
        transition={
          reduce ? { duration: 0 } : { ...SPRING, opacity: { duration: 0.2 }, scale: { duration: 0.25, ease: EASE } }
        }
      >
        {placed.side !== "inside" && (
          <span
            aria-hidden="true"
            className={cn(
              "absolute size-3 rotate-45 border-border bg-card",
              placed.side === "bottom" ? "-top-1.5 border-t border-l" : "-bottom-1.5 border-r border-b",
            )}
            style={{ left: placed.arrowLeft - 6 }}
          />
        )}

        <div className="flex items-center justify-between gap-3">
          <div aria-hidden="true" className="flex items-center gap-1">
            {Array.from({ length: total }, (_, i) => (
              <motion.span
                key={i}
                className={cn(
                  "h-1.5 rounded-full",
                  i === index ? "bg-primary" : i < index ? "bg-primary/40" : "bg-muted",
                )}
                animate={{ width: i === index ? 18 : 6 }}
                transition={reduce ? { duration: 0 } : { duration: 0.3, ease: EASE }}
              />
            ))}
          </div>
          <span className="text-xs font-bold text-ink-400">
            {index + 1} / {total}
          </span>
        </div>

        {/* 내용이 바뀔 때만 살짝 떠오르며 나타난다. 화면 낭독기에는 단계가 바뀔 때 제목·본문을 읽어 준다 */}
        <motion.div
          key={step.id}
          className="mt-3"
          aria-live="polite"
          initial={reduce ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: EASE }}
        >
          <h2 id={titleId} className="text-[17px] leading-snug font-extrabold tracking-[-0.02em] text-foreground">
            {step.title}
          </h2>
          <p className="mt-1.5 text-[15px] leading-relaxed text-ink-600">{step.body}</p>
        </motion.div>

        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={onSkip}
            className="min-h-11 shrink-0 rounded-xl px-2 text-sm font-semibold text-ink-500 transition-colors hover:text-foreground"
          >
            그만 보기
          </button>
          {/* 직접 눌러 보는 단계에는 다음 버튼을 두지 않는다. 누를 것은 손가락이 가리키는 실제 버튼 하나뿐이다 (SCRUM-372) */}
          {!interactive && (
            <div className="ml-auto flex items-center gap-2">
              <button
                ref={nextRef}
                type="button"
                onClick={next}
                className={cn(
                  "relative inline-flex min-h-11 items-center justify-center gap-1 rounded-xl bg-primary px-5 font-extrabold text-primary-foreground transition-[background-color,scale] hover:bg-primary-hover active:scale-[0.97]",
                  !reduce && "animate-[coach-pulse_1.9s_ease-out_infinite]",
                )}
              >
                {/* 직접 누를 버튼과 같은 파동을 다음 버튼에도 둔다. 어느 단계든 누를 곳이 한눈에 보이게 한다 */}
                {!reduce && (
                  <>
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 rounded-[inherit] border-2 border-primary animate-[coach-ripple_1.7s_ease-out_infinite]"
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 rounded-[inherit] border-2 border-primary animate-[coach-ripple_1.7s_ease-out_0.85s_infinite]"
                    />
                  </>
                )}
                {step.cta ?? (last ? "시작하기" : "다음")}
                {!last && !step.cta && <ChevronRight className="size-5" aria-hidden="true" />}
              </button>
            </div>
          )}
        </div>
      </motion.div>
    </div>,
    document.body,
  );
}
