"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { padRect, placeCard, type CoachStep, type Rect, type Size } from "@/lib/coach-marks";
import { cn } from "@/lib/utils";

/** 짚는 요소 둘레 여백(px) */
const PAD = 6;
const EASE = [0.22, 1, 0.36, 1] as const;
const SPRING = { type: "spring", stiffness: 280, damping: 32, mass: 0.9 } as const;

/** 화면에 보이는 `data-coach` 요소. 같은 이름이 여럿이면(웹·앱 모양 겹침) 보이는 것을 고른다 */
function findTarget(id: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(`[data-coach="${id}"]`)) {
    const box = el.getBoundingClientRect();
    if (box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== "hidden") return el;
  }
  return null;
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

/**
 * 화면의 주요 부분을 차례로 짚는 투어. 짚는 요소만 밝히고 나머지는 어둡게 한다.
 * - 밝은 영역은 다음 요소로 스프링처럼 부드럽게 옮겨 가고, 설명 카드는 따라 움직이며 내용이 바뀐다.
 * - 화면에 없거나 보이지 않는 요소의 단계는 건너뛴다. 요소가 화면 밖이면 보이게 스크롤한다.
 * - 스크롤·크기 변화·창이 움직이는 중에도 요소를 따라간다(매 프레임 위치를 읽는다).
 * - 어두운 바탕을 눌러도 아무 일도 없다(실수로 닫히지 않게). 건너뛰기·Esc 로 닫는다.
 * - 동작 줄이기면 이동·떠오르는 움직임 없이 바로 바뀐다.
 */
export function CoachTour({
  steps,
  onFinish,
  onSkip,
  onEmpty,
}: {
  steps: readonly CoachStep[];
  onFinish: () => void;
  onSkip: () => void;
  /** 짚을 요소가 하나도 화면에 없을 때 */
  onEmpty: () => void;
}) {
  const reduce = useReducedMotion() ?? false;
  const titleId = useId();
  // 시작할 때 화면에 있는 단계만 남긴다(안내는 브라우저에서 사용자가 연 뒤에만 그려지므로 DOM 을 읽어도 된다)
  const [available] = useState<readonly CoachStep[]>(() => steps.filter((candidate) => findTarget(candidate.target)));
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [radius, setRadius] = useState(14);
  const [viewport, setViewport] = useState<Size>({ width: 390, height: 844 });
  const [card, setCard] = useState<Size>({ width: 320, height: 190 });
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);

  // 짚을 요소가 하나도 없으면 바로 닫는다
  useEffect(() => {
    if (available.length === 0) onEmpty();
    // 시작할 때 한 번만 본다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const step = available[index] ?? null;
  const total = available.length;
  const last = index === total - 1;

  // 열기 전에 있던 곳으로 초점을 돌려주기 위해 기억해 둔다
  useEffect(() => {
    opener.current = document.activeElement;
    return () => {
      if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
    };
  }, []);

  // 짚는 요소를 따라간다: 보이게 스크롤한 뒤 매 프레임 위치를 읽어 움직임·스크롤·크기 변화를 따른다
  useEffect(() => {
    if (!step) return;
    const first = findTarget(step.target);
    if (first) {
      const box = first.getBoundingClientRect();
      const { height } = viewportSize();
      if (box.top < 72 || box.bottom > height - 72) {
        first.scrollIntoView({ block: "center", inline: "nearest", behavior: reduce ? "auto" : "smooth" });
      }
    }
    let frame = 0;
    const tick = () => {
      const el = findTarget(step.target);
      if (el) {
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
      }
      const size = viewportSize();
      setViewport((prev) => (prev.width === size.width && prev.height === size.height ? prev : size));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [step, reduce]);

  // 설명 카드 크기를 재서 위치 계산에 쓴다(내용 길이에 따라 달라진다)
  const hasRect = rect !== null;
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const next = { width: el.offsetWidth, height: el.offsetHeight };
    setCard((prev) => (prev.width === next.width && prev.height === next.height ? prev : next));
  }, [step, hasRect]);

  // 단계가 바뀔 때마다 다음 버튼으로 초점을 옮겨 키보드·화면 낭독기가 이어서 쓸 수 있게 한다
  useEffect(() => {
    if (step) nextRef.current?.focus({ preventScroll: true });
  }, [step]);

  const go = (delta: number) => setIndex((i) => Math.min(total - 1, Math.max(0, i + delta)));
  const next = () => (last ? onFinish() : go(1));

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onSkip();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      next();
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      go(-1);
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

  if (!step || !rect || typeof document === "undefined") {
    // 요소를 찾는 한두 프레임 동안은 어둡게만 덮어 아래 화면을 누르지 못하게 한다
    return typeof document === "undefined"
      ? null
      : createPortal(<div aria-hidden="true" className="fixed inset-0 z-[80] touch-none" />, document.body);
  }

  const spot = padRect(rect, PAD, viewport);
  const cardWidth = Math.min(320, viewport.width - 24);
  const placed = placeCard({
    target: spot,
    viewport,
    card: { width: cardWidth, height: card.height },
    placement: step.placement,
  });

  return createPortal(
    <div
      className="fixed inset-0 z-[80] touch-none select-none"
      onKeyDown={onKeyDown}
      // 어두운 바탕 위의 누름은 아래 화면에 닿지 않게 막는다
      onPointerDown={(event) => event.stopPropagation()}
    >
      {/* 밝은 영역: 둘레를 아주 큰 그림자로 어둡게 칠한다. 위치·크기가 스프링으로 옮겨 가 부드럽게 다음 요소를 비춘다 */}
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
          )}
        />
      </motion.div>

      <motion.div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-coach="tour"
        className="fixed rounded-2xl border border-border bg-card p-4 shadow-lifted"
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
            건너뛰기
          </button>
          <div className="ml-auto flex items-center gap-2">
            {index > 0 && (
              <button
                type="button"
                onClick={() => go(-1)}
                aria-label="이전 단계"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-input bg-card text-ink-600 transition-[background-color,scale] hover:bg-secondary active:scale-95"
              >
                <ChevronLeft className="size-5" aria-hidden="true" />
              </button>
            )}
            <button
              ref={nextRef}
              type="button"
              onClick={next}
              className="inline-flex min-h-11 items-center justify-center gap-1 rounded-xl bg-primary px-5 font-extrabold text-primary-foreground transition-[background-color,scale] hover:bg-primary-hover active:scale-[0.97]"
            >
              {last ? "시작하기" : "다음"}
              {!last && <ChevronRight className="size-5" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </motion.div>
    </div>,
    document.body,
  );
}
