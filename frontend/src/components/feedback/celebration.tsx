"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { Mascot } from "@/components/mascot";
import { haptic } from "@/lib/native";
import { cn } from "@/lib/utils";

/** 색종이가 다 떨어질 때까지(ms). 이 뒤에는 그리기를 멈춘다 */
const CONFETTI_MS = 3200;
/** 양쪽 아래 모서리에서 쏘아 올리는 색종이 수(한쪽) */
const PIECES_PER_SIDE = 70;

type Piece = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  rotation: number;
  spin: number;
  /** 0: 네모 종이, 1: 둥근 점, 2: 가는 띠 */
  shape: 0 | 1 | 2;
};

/**
 * 다 해냈을 때의 축하. 화면 양쪽 아래에서 색종이가 터져 오르고, 가운데 카드에서 박수 손이 짝짝 친다.
 * 색은 서비스 토큰(주황·노랑·초록 등)에서 읽는다. 동작 줄이기면 색종이 없이 카드만 보인다.
 * 바깥을 누르거나 확인을 누르면 닫힌다. 새 의존성 없이 canvas 로 그린다.
 */
export function Celebration({
  open,
  title,
  description,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  onClose: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    haptic("success");
    button.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    const element = canvas.current;
    if (!open || !element) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const context = element.getContext("2d");
    if (!context) return;

    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    element.width = width * ratio;
    element.height = height * ratio;
    context.scale(ratio, ratio);

    const style = getComputedStyle(document.documentElement);
    const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    const colors = [
      token("--brand", "#ea580c"),
      token("--brand-light", "#fb923c"),
      token("--primary", "#c2410c"),
      token("--highlight", "#ffd84d"),
      token("--success-500", "#10b981"),
      token("--map-me", "#2563eb"),
      token("--brand-200", "#fed7aa"),
    ];
    const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)] as T;

    // 양쪽 아래 모서리에서 안쪽 위로 부채꼴로 쏜다 (토스의 축하 폭죽처럼)
    const pieces: Piece[] = [];
    for (const side of [-1, 1] as const) {
      for (let i = 0; i < PIECES_PER_SIDE; i++) {
        const angle = (-90 + side * -(18 + Math.random() * 42)) * (Math.PI / 180);
        const speed = (11 + Math.random() * 9) * Math.min(1.25, Math.max(0.8, height / 760));
        pieces.push({
          x: side === -1 ? -10 : width + 10,
          y: height * (0.78 + Math.random() * 0.12),
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: 6 + Math.random() * 7,
          color: pick(colors),
          rotation: Math.random() * Math.PI * 2,
          spin: (Math.random() - 0.5) * 0.35,
          shape: pick([0, 0, 1, 2] as const),
        });
      }
    }

    const start = performance.now();
    let last = start;
    let frame = 0;
    const draw = (now: number) => {
      const elapsed = now - start;
      // 프레임이 밀려도 같은 속도로 떨어지게 60fps 기준 배수로 움직인다
      const step = Math.min(3, (now - last) / 16.67);
      last = now;
      context.clearRect(0, 0, width, height);
      const fade = elapsed > CONFETTI_MS - 700 ? Math.max(0, (CONFETTI_MS - elapsed) / 700) : 1;
      for (const piece of pieces) {
        piece.vy += 0.32 * step;
        piece.vx *= 0.985 ** step;
        piece.vy *= 0.99 ** step;
        piece.x += piece.vx * step + Math.sin((elapsed + piece.size * 90) / 220) * 0.6;
        piece.y += piece.vy * step;
        piece.rotation += piece.spin * step;
        context.save();
        context.globalAlpha = fade;
        context.translate(piece.x, piece.y);
        context.rotate(piece.rotation);
        context.fillStyle = piece.color;
        if (piece.shape === 1) {
          context.beginPath();
          context.arc(0, 0, piece.size / 2.6, 0, Math.PI * 2);
          context.fill();
        } else if (piece.shape === 2) {
          context.fillRect(-piece.size / 2, -1.2, piece.size * 1.4, 2.4);
        } else {
          // 종이가 뒤집히는 것처럼 세로로 납작해졌다 펴진다
          const flip = Math.abs(Math.cos(piece.rotation * 2));
          context.fillRect(-piece.size / 2, (-piece.size / 2) * flip, piece.size, piece.size * flip * 0.7);
        }
        context.restore();
      }
      if (elapsed < CONFETTI_MS) frame = requestAnimationFrame(draw);
      else context.clearRect(0, 0, width, height);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-6" role="presentation">
      <button
        type="button"
        aria-label="축하 창 닫기"
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-foreground/35 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300"
        data-no-press
      />
      <canvas ref={canvas} aria-hidden="true" className="pointer-events-none fixed inset-0 size-full" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="celebration-title"
        aria-describedby="celebration-description"
        className="relative w-full max-w-80 rounded-3xl bg-card px-6 pt-7 pb-5 text-center shadow-lifted motion-safe:animate-[celebrate-pop_0.55s_cubic-bezier(0.34,1.56,0.64,1)_both]"
      >
        {/* 박수 손: 짝짝 치며 양옆으로 작은 빛줄기가 튄다 */}
        <div className="relative mx-auto -mt-16 mb-1 flex size-24 items-center justify-center rounded-full border-4 border-card bg-highlight shadow-float">
          <span
            aria-hidden="true"
            className="text-[44px] leading-none motion-safe:animate-[clap_0.36s_ease-in-out_0.35s_7_alternate]"
          >
            👏
          </span>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <span
              key={i}
              aria-hidden="true"
              style={{ rotate: `${i * 60 - 15}deg` }}
              className="absolute inset-0 flex justify-center"
            >
              <span
                className={cn(
                  "mt-[-14px] h-3 w-1 rounded-full",
                  i % 2 === 0 ? "bg-brand" : "bg-highlight",
                  "opacity-0 motion-safe:animate-[clap-spark_0.72s_ease-out_0.4s_3]",
                )}
              />
            </span>
          ))}
        </div>
        <Mascot mood="happy" className="mx-auto -mb-1 size-14" />
        <h2 id="celebration-title" className="mt-2 text-xl font-extrabold tracking-tight break-keep text-foreground">
          {title}
        </h2>
        <p id="celebration-description" className="mt-1.5 text-sm leading-relaxed break-keep text-ink-600">
          {description}
        </p>
        <button
          ref={button}
          type="button"
          onClick={onClose}
          className="mt-5 flex min-h-12 w-full items-center justify-center rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          고마워요
        </button>
      </div>
    </div>,
    document.body,
  );
}
