import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type MascotMood = "default" | "thinking" | "happy";

/**
 * 기다리는 마스코트의 움직임 (SCRUM-345 시안). 어디에 무엇을 쓰는지는 MascotLoader 주석을 따른다.
 * - hop: 깡충 뛰기. 앱 스플래시와 같은 리듬
 * - wave: 몸은 둥실거리고 차양 줄무늬가 왼쪽부터 차례로 펄럭인다
 * - walk: 발을 번갈아 들며 뒤뚱 걷고 바닥 점선이 뒤로 흐른다
 */
export type MascotMotion = "hop" | "wave" | "walk";

type MascotProps = {
  mood?: MascotMood;
  className?: string;
  /** 화면 낭독기에 읽힐 이름. 없으면 장식으로 숨긴다. */
  label?: string;
  /**
   * 기다리는 동안 앱 스플래시(mobile AnimatedSplash)처럼 깡충 뛰고 눈을 깜빡인다. 움직임은 globals.css 의
   * mascot-hop·mascot-blink 가 내고, "동작 줄이기"면 움직이지 않는다. 기다림이 멈추면 false 로 바꿔 멈춘다.
   */
  animated?: boolean;
  /** animated 일 때의 움직임. 기본은 깡충 뛰기 */
  motion?: MascotMotion;
};

const AWNING_STRIPES = [0, 1, 2, 3];

/** 차양 지붕이 달린 작은 가게 모양 마스코트. 색은 globals.css 토큰만 쓴다. */
export function Mascot({ mood = "default", className, label, animated = false, motion = "hop" }: MascotProps) {
  const walking = animated && motion === "walk";
  return (
    <svg
      viewBox="0 0 120 120"
      className={cn("size-20 shrink-0", className)}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-mascot-animated={animated ? motion : undefined}
    >
      {walking ? (
        // 걷는 동안에는 그림자 대신 뒤로 흐르는 바닥 점선을 둔다
        <line
          x1="0"
          y1="110"
          x2="120"
          y2="110"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray="10 9"
          className="stroke-ink-200"
          data-mascot-ground=""
        />
      ) : (
        // 그림자는 땅에 남고, 몸이 뛰어오르면 작아진다
        <ellipse cx="60" cy="110" rx="34" ry="5" className="fill-ink-200" data-mascot-shadow="" />
      )}
      <g data-mascot-body="">
        <rect x="40" y="98" width="12" height="9" rx="4" className="fill-foreground" data-mascot-foot="left" />
        <rect x="68" y="98" width="12" height="9" rx="4" className="fill-foreground" data-mascot-foot="right" />
        <rect x="22" y="44" width="76" height="58" rx="16" strokeWidth="3" className="fill-card stroke-foreground" />
        <rect x="12" y="22" width="96" height="11" rx="5.5" className="fill-primary" />
        {AWNING_STRIPES.map((i) => {
          const x = 14 + 23 * i;
          return (
            <path
              key={i}
              d={`M ${x} 31 h 23 v 13 a 11.5 11.5 0 0 1 -23 0 Z`}
              className={i % 2 === 0 ? "fill-brand" : "fill-brand-100"}
              data-mascot-stripe=""
              style={{ animationDelay: `${i * 120}ms` }}
            />
          );
        })}
        <circle cx="37" cy="82" r="5" className="fill-coral-soft" />
        <circle cx="83" cy="82" r="5" className="fill-coral-soft" />
        {/* 눈·입만 위아래로 접어 깜빡인다 */}
        <g data-mascot-face="">
          <MascotFace mood={mood} />
        </g>
      </g>
    </svg>
  );
}

/** 앱 스플래시의 점 세 개. 차례로 밝아지며 기다리는 중임을 보여 준다. 장식이라 낭독기에서는 숨긴다. */
export function LoadingDots({ className }: { className?: string }) {
  return (
    <span className={cn("flex gap-1.5", className)} aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          data-loading-dot=""
          className="size-[7px] rounded-full bg-brand opacity-25"
          style={{ animationDelay: `${i * 225}ms` }}
        />
      ))}
    </span>
  );
}

type MascotLoaderProps = {
  /** 무엇을 기다리는지. 화면 낭독기에도 이 문구가 읽힌다 */
  message: ReactNode;
  /** 문구 아래 덧붙이는 짧은 설명 */
  detail?: ReactNode;
  /** lg: 화면 전체를 기다릴 때, md: 화면 한 칸을 처음 채울 때 */
  size?: "lg" | "md";
  motion?: MascotMotion;
  mood?: MascotMood;
  className?: string;
  /** true 면 0.3초 기다리지 않고 바로 나타난다. 캐시 적중처럼 조회가 필요 없을 때는 아예 띄우지 않아 깜빡일 일이 없는 자리에 쓴다 */
  instant?: boolean;
};

/**
 * 마스코트 + 문구 + 점 세 개를 묶은 대기 표시 (SCRUM-345).
 * 길고 단계가 있는 기다림(로그인 처리·진단 실행·계약서 분석)은 lg, 화면 한 칸을 처음 채울 때(목록 첫 로딩)는 md 와 wave 를 쓴다.
 * 버튼·칸 하나의 짧은 기다림은 MascotSpinner 를 쓴다.
 * 금방 끝나는 기다림에서 깜빡이지 않게 약 0.3초 뒤에 나타난다(globals.css 의 data-loader-delay). 문구는 처음부터 있어 낭독기는 바로 읽는다.
 */
export function MascotLoader({
  message,
  detail,
  size = "lg",
  motion = "hop",
  mood = "default",
  className,
  instant = false,
}: MascotLoaderProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-mascot-loader=""
      data-loader-delay={instant ? undefined : ""}
      className={cn("flex flex-col items-center gap-3 text-center", className)}
    >
      <Mascot animated motion={motion} mood={mood} className={size === "lg" ? "size-28" : "size-20"} />
      <div className="space-y-1">
        <p className={cn("font-bold text-ink-700", size === "lg" ? "text-base" : "text-sm")}>{message}</p>
        {detail ? <p className="text-sm text-muted-foreground">{detail}</p> : null}
      </div>
      <LoadingDots />
    </div>
  );
}

/**
 * 작은 대기 아이콘의 움직임 (SCRUM-345 시안).
 * - hop: 통통 튀기. 누른 버튼 안
 * - lights: 차양 칸이 왼쪽부터 차례로 켜진다. 카드·목록을 새로 받을 때
 * - tilt: 고개를 갸웃한다. 주소·경계·위치처럼 무언가 찾는 중일 때
 */
export type SpinnerMotion = "hop" | "lights" | "tilt";

const MINI_STRIPE_WIDTH = 4.75;

/**
 * 16~24px 자리에 쓰는 작은 대기 아이콘. 원래 그림은 이 크기에서 뭉개져서 발·볼을 뺀 전용 그림을 쓴다.
 * 장식이라 낭독기에서는 숨기므로, 옆에 무엇을 기다리는지 글자를 두거나 버튼에 aria-busy 를 단다.
 * 움직임은 globals.css 의 mini-mascot-* 가 내고 "동작 줄이기"면 멈춘다.
 */
export function MascotSpinner({ motion = "hop", className }: { motion?: SpinnerMotion; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("size-4 shrink-0", className)} aria-hidden="true" data-mini-mascot={motion}>
      <g data-mini-body="">
        <rect
          x="4"
          y="9.5"
          width="16"
          height="12"
          rx="3.5"
          strokeWidth="1.25"
          className="fill-card stroke-foreground"
        />
        <rect x="2" y="4" width="20" height="3" rx="1.5" className="fill-primary" />
        {AWNING_STRIPES.map((i) => {
          const x = 2.5 + MINI_STRIPE_WIDTH * i;
          const half = MINI_STRIPE_WIDTH / 2;
          return (
            <path
              key={i}
              d={`M ${x} 6.5 h ${MINI_STRIPE_WIDTH} v 2.4 a ${half} ${half} 0 0 1 -${MINI_STRIPE_WIDTH} 0 Z`}
              className={motion === "lights" || i % 2 === 0 ? "fill-brand" : "fill-brand-200"}
              data-mini-stripe=""
              style={motion === "lights" ? { animationDelay: `${i * 220}ms` } : undefined}
            />
          );
        })}
        <g data-mini-eyes="">
          <circle cx="9.5" cy="15" r="1.15" className="fill-foreground" />
          <circle cx="14.5" cy="15" r="1.15" className="fill-foreground" />
        </g>
        <path
          d="M 10.6 18 q 1.4 1.2 2.8 0"
          strokeWidth="1"
          strokeLinecap="round"
          className="fill-none stroke-foreground"
        />
      </g>
    </svg>
  );
}

function MascotFace({ mood }: { mood: MascotMood }) {
  const stroke = "fill-none stroke-foreground";
  if (mood === "happy") {
    return (
      <g strokeWidth="3" strokeLinecap="round">
        <path d="M 41 73 q 5 -6 10 0" className={stroke} />
        <path d="M 69 73 q 5 -6 10 0" className={stroke} />
        <path d="M 50 82 q 10 10 20 0" className={stroke} />
      </g>
    );
  }
  if (mood === "thinking") {
    return (
      <g>
        <circle cx="47" cy="69" r="4" className="fill-foreground" />
        <circle cx="75" cy="69" r="4" className="fill-foreground" />
        <circle cx="60" cy="85" r="3.5" strokeWidth="3" className={stroke} />
      </g>
    );
  }
  return (
    <g>
      <circle cx="46" cy="72" r="4" className="fill-foreground" />
      <circle cx="74" cy="72" r="4" className="fill-foreground" />
      <path d="M 52 83 q 8 7 16 0" strokeWidth="3" strokeLinecap="round" className={stroke} />
    </g>
  );
}

/** 마스코트와 말풍선. 단계 안내처럼 짧은 도움말에 쓴다. */
export function MascotTip({ mood = "default", children }: { mood?: MascotMood; children: ReactNode }) {
  return (
    <div className="flex items-end gap-2">
      <Mascot mood={mood} className="size-14" />
      <p className="relative mb-2 rounded-2xl rounded-bl-sm border border-border bg-secondary px-3.5 py-2.5 text-sm leading-relaxed text-ink-700">
        {children}
      </p>
    </div>
  );
}
