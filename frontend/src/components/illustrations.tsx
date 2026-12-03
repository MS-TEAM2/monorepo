"use client";

import { motion } from "motion/react";

import { useReducedMotionSafe } from "@/components/motion";
import { cn } from "@/lib/utils";

/**
 * 서비스 일러스트. 마스코트와 같은 차양 지붕 가게를 소재로 쓴다. 색은 globals.css 토큰만 쓴다.
 * 움직임은 화면마다 한 번(들어올 때) 또는 기다리는 동안의 반복 하나만 둔다. "동작 줄이기"면 마지막 모습만 그린다.
 * 첫 렌더는 서버 HTML 과 같도록 움직이는 모습으로 그리고, 동작 줄이기면 바로 그림을 새로 그려(key) 마지막 모습으로 바꾼다.
 * 모두 장식이라 화면 낭독기에서는 숨긴다(글로 같은 내용을 함께 쓴다).
 */

const SPRING = { type: "spring", stiffness: 260, damping: 18 } as const;

/** 차양 지붕(물결 줄무늬). x 에서 시작해 width 만큼, 줄 수 count */
function Awning({
  x,
  y,
  width,
  count,
  tone,
}: {
  x: number;
  y: number;
  width: number;
  count: number;
  tone: "brand" | "closed";
}) {
  const w = width / count;
  return (
    <g>
      <rect
        x={x - 3}
        y={y - 7}
        width={width + 6}
        height={8}
        rx={4}
        className={tone === "brand" ? "fill-primary" : "fill-map-closed-stroke"}
      />
      {Array.from({ length: count }, (_, i) => (
        <path
          key={i}
          d={`M ${x + w * i} ${y} h ${w} v 9 a ${w / 2} ${w / 2} 0 0 1 ${-w} 0 Z`}
          className={
            tone === "brand"
              ? i % 2 === 0
                ? "fill-brand"
                : "fill-brand-100"
              : i % 2 === 0
                ? "fill-map-closed"
                : "fill-map-closed-light"
          }
        />
      ))}
    </g>
  );
}

/**
 * 골목 가게 세 곳 위로 핀이 떨어지고 상권·생존·손익·계약서 말풍선이 차례로 뜬다.
 * 서비스가 하는 일(한 자리를 골라 네 가지를 본다)을 그림 하나로 보여 준다. 로그인·진단 빈 화면에 쓴다.
 */
export function StreetScene({ className }: { className?: string }) {
  const reduce = useReducedMotionSafe();
  const enter = (delay: number) =>
    reduce
      ? {}
      : {
          initial: { opacity: 0, y: 10, scale: 0.9 },
          animate: { opacity: 1, y: 0, scale: 1 },
          transition: { ...SPRING, delay },
        };
  // 가운데 핀(x 145–189)을 피해 양옆으로 둔다
  const bubbles = [
    { x: 4, y: 20, w: 56, label: "상권" },
    { x: 82, y: 4, w: 56, label: "생존" },
    { x: 196, y: 4, w: 56, label: "손익" },
    { x: 266, y: 20, w: 64, label: "계약서" },
  ];
  return (
    <svg
      key={reduce ? "still" : "moving"}
      viewBox="0 0 334 190"
      className={cn("h-auto w-full", className)}
      aria-hidden="true"
    >
      {/* 땅 */}
      <rect x="0" y="168" width="334" height="22" rx="11" className="fill-brand-50" />
      <path
        d="M 14 179 h 306"
        strokeDasharray="10 9"
        strokeWidth="2"
        strokeLinecap="round"
        className="fill-none stroke-brand-200"
      />

      {/* 왼쪽 가게 */}
      <g>
        <rect x="18" y="104" width="80" height="66" rx="8" strokeWidth="2.5" className="fill-card stroke-foreground" />
        <Awning x={22} y={104} width={72} count={4} tone="brand" />
        <rect x="30" y="128" width="26" height="20" rx="4" className="fill-brand-100" />
        <rect
          x="64"
          y="130"
          width="22"
          height="40"
          rx="4"
          strokeWidth="2"
          className="fill-secondary stroke-foreground"
        />
      </g>

      {/* 가운데 가게: 고른 자리. 마스코트 얼굴 */}
      <g>
        <rect x="118" y="86" width="98" height="84" rx="12" strokeWidth="3" className="fill-card stroke-foreground" />
        <Awning x={122} y={86} width={90} count={5} tone="brand" />
        <circle cx="152" cy="128" r="3.6" className="fill-foreground" />
        <circle cx="182" cy="128" r="3.6" className="fill-foreground" />
        <path d="M 160 138 q 7 6 14 0" strokeWidth="3" strokeLinecap="round" className="fill-none stroke-foreground" />
        <circle cx="142" cy="138" r="4" className="fill-brand-100" />
        <circle cx="192" cy="138" r="4" className="fill-brand-100" />
      </g>

      {/* 오른쪽 가게: 문 닫은 가게 (같은 골목의 폐업) */}
      <g>
        <rect
          x="236"
          y="108"
          width="80"
          height="62"
          rx="8"
          strokeWidth="2.5"
          className="fill-map-closed-light stroke-map-closed-stroke"
        />
        <Awning x={240} y={108} width={72} count={4} tone="closed" />
        {[128, 136, 144, 152, 160].map((y) => (
          <path key={y} d={`M 248 ${y} h 56`} strokeWidth="2" className="stroke-map-closed" />
        ))}
      </g>

      {/* 핀 */}
      <motion.g
        {...(reduce
          ? {}
          : {
              initial: { y: -46, opacity: 0 },
              animate: { y: 0, opacity: 1 },
              transition: { type: "spring", stiffness: 420, damping: 14, delay: 0.15 },
            })}
      >
        <path
          d="M 167 34 c -13 0 -22 9.5 -22 21.5 c 0 15 22 30.5 22 30.5 s 22 -15.5 22 -30.5 c 0 -12 -9 -21.5 -22 -21.5 Z"
          className="fill-primary"
        />
        <circle cx="167" cy="55" r="8" className="fill-card" />
      </motion.g>
      {/* 핀이 닿는 자리의 물결 */}
      {!reduce && (
        <motion.ellipse
          cx="167"
          cy="176"
          rx="26"
          ry="5"
          className="fill-none stroke-brand-300"
          strokeWidth="2"
          initial={{ opacity: 0, scale: 0.4 }}
          animate={{ opacity: [0, 0.9, 0], scale: [0.4, 1.4, 1.8] }}
          transition={{ duration: 1.6, delay: 0.55, repeat: Infinity, repeatDelay: 1.4 }}
          style={{ transformBox: "fill-box", transformOrigin: "center" }}
        />
      )}

      {/* 말풍선 */}
      {bubbles.map((bubble, i) => (
        <motion.g
          key={bubble.label}
          {...enter(0.55 + i * 0.12)}
          style={{ transformBox: "fill-box", transformOrigin: "bottom center" }}
        >
          <rect
            x={bubble.x}
            y={bubble.y + 40}
            width={bubble.w}
            height={26}
            rx={13}
            strokeWidth="1.5"
            className="fill-card stroke-brand-200"
          />
          <text
            x={bubble.x + bubble.w / 2}
            y={bubble.y + 57.5}
            textAnchor="middle"
            className="fill-foreground text-[12px] font-extrabold"
          >
            {bubble.label}
          </text>
        </motion.g>
      ))}
    </svg>
  );
}

/**
 * 계약서 위로 스캔 빛이 지나가고 형광펜이 두 줄 그어진다.
 * loop 면 분석을 기다리는 동안 계속 훑는다(분석 중 화면). 아니면 들어올 때 한 번(올리기 화면).
 */
export function ContractScan({ className, loop = false }: { className?: string; loop?: boolean }) {
  const reduce = useReducedMotionSafe();
  const lines = [44, 58, 72, 86, 100, 114, 128];
  const marks = [
    { y: 70, w: 64, delay: 0.7 },
    { y: 112, w: 46, delay: 1.0 },
  ];
  return (
    <svg
      key={reduce ? "still" : "moving"}
      viewBox="0 0 200 170"
      className={cn("h-auto w-full", className)}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="scan-beam" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--brand)" stopOpacity="0" />
          <stop offset="1" stopColor="var(--brand)" stopOpacity="0.28" />
        </linearGradient>
        <clipPath id="scan-paper">
          <rect x="46" y="16" width="108" height="140" rx="10" />
        </clipPath>
      </defs>

      {/* 뒤 장 */}
      <rect
        x="58"
        y="24"
        width="108"
        height="140"
        rx="10"
        transform="rotate(5 112 94)"
        className="fill-brand-50 stroke-brand-200"
        strokeWidth="1.5"
      />
      {/* 앞 장 */}
      <rect x="46" y="16" width="108" height="140" rx="10" strokeWidth="2.5" className="fill-card stroke-foreground" />
      <rect x="60" y="28" width="46" height="7" rx="3.5" className="fill-foreground" />

      {/* 형광펜. 글줄보다 먼저 그려 글줄이 위로 보인다 */}
      {marks.map((mark) => (
        <motion.rect
          key={mark.y}
          x="58"
          y={mark.y - 5}
          height="12"
          rx="3"
          className="fill-highlight"
          {...(reduce
            ? { width: mark.w }
            : {
                initial: { width: 0 },
                animate: { width: mark.w },
                transition: loop
                  ? { duration: 0.5, delay: mark.delay, repeat: Infinity, repeatDelay: 2.1, ease: "easeOut" }
                  : { duration: 0.5, delay: mark.delay, ease: "easeOut" },
              })}
        />
      ))}
      {lines.map((y, i) => (
        <rect key={y} x="60" y={y} width={i % 3 === 2 ? 52 : 80} height="4" rx="2" className="fill-ink-200" />
      ))}
      {/* 도장 자리 */}
      <circle cx="132" cy="138" r="9" strokeWidth="2" className="fill-none stroke-brand-300" />

      {/* 스캔 빛 */}
      {!reduce && (
        <g clipPath="url(#scan-paper)">
          <motion.g
            initial={{ y: -40 }}
            animate={{ y: 150 }}
            transition={
              loop
                ? { duration: 1.6, repeat: Infinity, repeatDelay: 1, ease: "easeInOut" }
                : { duration: 1.2, ease: "easeInOut", delay: 0.1 }
            }
          >
            <rect x="40" y="-4" width="120" height="40" fill="url(#scan-beam)" />
            <rect x="40" y="35" width="120" height="2.5" rx="1.25" className="fill-brand" />
          </motion.g>
        </g>
      )}

      {/* 모서리 맞춤 표시 */}
      {["M 36 30 v -16 h 16", "M 148 14 h 16 v 16", "M 36 142 v 16 h 16", "M 148 158 h 16 v -16"].map((d) => (
        <path
          key={d}
          d={d}
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="fill-none stroke-primary"
        />
      ))}
    </svg>
  );
}

/** 문에 걸린 `준비 중` 팻말이 살짝 흔들린다. 없는 주소(404)에 쓴다 */
export function ClosedSign({ className }: { className?: string }) {
  const reduce = useReducedMotionSafe();
  return (
    <svg
      key={reduce ? "still" : "moving"}
      viewBox="0 0 220 170"
      className={cn("h-auto w-full", className)}
      aria-hidden="true"
    >
      <rect x="20" y="40" width="180" height="128" rx="12" strokeWidth="3" className="fill-card stroke-foreground" />
      <Awning x={26} y={40} width={168} count={7} tone="brand" />
      <rect
        x="40"
        y="80"
        width="64"
        height="88"
        rx="6"
        strokeWidth="2.5"
        className="fill-secondary stroke-foreground"
      />
      <circle cx="94" cy="128" r="3.5" className="fill-foreground" />
      <rect x="118" y="80" width="64" height="46" rx="6" className="fill-brand-50" />
      <circle cx="72" cy="66" r="3" className="fill-foreground" />
      <motion.g
        style={{ transformBox: "view-box", transformOrigin: "72px 66px" }}
        {...(reduce
          ? {}
          : {
              initial: { rotate: -14 },
              animate: { rotate: [-14, 9, -6, 4, -2] },
              transition: { duration: 2.4, ease: "easeOut" },
            })}
      >
        <path d="M 72 66 L 48 92 M 72 66 L 96 92" strokeWidth="2" className="fill-none stroke-foreground" />
        <rect
          x="36"
          y="90"
          width="72"
          height="30"
          rx="7"
          strokeWidth="2.5"
          className="fill-primary stroke-foreground"
        />
        <text x="72" y="110" textAnchor="middle" className="fill-primary-foreground text-[13px] font-extrabold">
          준비 중
        </text>
      </motion.g>
    </svg>
  );
}
