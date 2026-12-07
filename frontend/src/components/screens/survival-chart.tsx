"use client";

import { SPRING_EASE, useCountUp, useEntered } from "@/components/motion";
import type { SurvivalRow } from "@/lib/survival-view";
import { cn } from "@/lib/utils";

const STAGGER_MS = 140;
const BAR_MS = 900;

/**
 * 1·2·3년 생존확률 막대. 줄마다 차례로 차오르고, 범위·기준선이 뒤따라 나타난다.
 * highlightYear 줄은 테두리·진한 막대로 앞세우고, 나머지는 숫자와 막대를 한 단계 낮춘다.
 */
export function SurvivalChart({
  rows,
  highlightYear = null,
}: {
  rows: readonly SurvivalRow[];
  highlightYear?: number | null;
}) {
  const entered = useEntered();
  return (
    <ul className="space-y-4">
      {rows.map((row, index) => (
        <SurvivalBar
          key={row.year}
          row={row}
          delay={index * STAGGER_MS}
          entered={entered}
          emphasis={highlightYear === null ? "normal" : row.year === highlightYear ? "strong" : "muted"}
        />
      ))}
    </ul>
  );
}

type Emphasis = "normal" | "strong" | "muted";

function SurvivalBar({
  row,
  delay,
  entered,
  emphasis,
}: {
  row: SurvivalRow;
  delay: number;
  entered: boolean;
  emphasis: Emphasis;
}) {
  const shown = useCountUp(row.prob, { delay });
  const transition = (property: string, extraDelay = 0, ms = BAR_MS) => ({
    transitionProperty: property,
    transitionDuration: `${ms}ms`,
    transitionTimingFunction: SPRING_EASE,
    transitionDelay: `${delay + extraDelay}ms`,
  });

  return (
    <li
      data-motion=""
      className={cn(
        "space-y-2",
        emphasis === "strong" && "-mx-3 rounded-2xl border border-brand-200 p-3",
        entered ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0",
      )}
      style={transition("opacity, transform", 0, 500)}
    >
      <div className="flex items-baseline justify-between tabular-nums">
        <span
          className={cn(
            "flex items-center gap-1.5 text-sm font-bold",
            emphasis === "muted" ? "text-ink-500" : "text-ink-700",
          )}
        >
          {row.year}년
          {emphasis === "strong" && (
            <span className="rounded-full bg-primary px-1.5 py-0.5 text-[11px] leading-none font-bold text-primary-foreground">
              핵심
            </span>
          )}
        </span>
        <span
          className={cn("font-extrabold text-primary", emphasis === "muted" ? "text-lg opacity-70" : "text-2xl")}
          aria-label={`${row.prob}%`}
        >
          {shown.toFixed(1)}
          <span className={cn("ml-0.5", emphasis === "muted" ? "text-sm" : "text-base")}>%</span>
        </span>
      </div>

      <div
        className={cn(
          "relative rounded-full bg-muted",
          emphasis === "muted" ? "h-2.5" : emphasis === "strong" ? "h-4" : "h-3.5",
        )}
        aria-hidden="true"
      >
        {/* 범위 띠: 막대가 거의 다 찬 뒤 옆으로 퍼진다. 범위가 없으면 그리지 않는다 */}
        {row.low !== null && row.high !== null && (
          <div
            data-motion=""
            className={cn(
              "absolute inset-y-0 origin-center rounded-full bg-brand-100",
              entered ? "scale-x-100 opacity-100" : "scale-x-0 opacity-0",
            )}
            style={{
              left: `${row.low}%`,
              width: `${Math.max(2, row.high - row.low)}%`,
              ...transition("transform, opacity", BAR_MS * 0.6, 600),
            }}
          />
        )}
        {/* 값 막대 */}
        <div
          data-motion=""
          className={cn(
            "absolute inset-y-0.5 left-0.5 rounded-full",
            emphasis === "muted" ? "bg-primary/45" : "bg-primary",
          )}
          style={{ width: entered ? `calc(${row.prob}% - 2px)` : "0%", ...transition("width") }}
        />
        {/* 서울 같은 업종 기준선: 위에서 내려와 꽂힌다 */}
        {!row.usesBaseline && row.baseline !== null && (
          <div
            data-motion=""
            className={cn(
              "absolute -inset-y-1.5 z-10 w-0.5 rounded-full bg-foreground",
              entered ? "translate-y-0 opacity-100" : "-translate-y-2 opacity-0",
            )}
            style={{ left: `${row.baseline}%`, ...transition("transform, opacity", BAR_MS * 0.8, 400) }}
          />
        )}
      </div>

      {/* 배지는 항상 오른쪽 끝. 왼쪽 범위 문구가 길면 문구만 자기 칸 안에서 줄바꿈한다 */}
      <div className="flex items-start justify-between gap-3 text-xs tabular-nums">
        <span className="min-w-0 flex-1 text-ink-500">
          {[
            row.low !== null && row.high !== null ? `범위 ${row.low}~${row.high}%` : null,
            !row.usesBaseline && row.baseline !== null ? `서울 같은 업종 ${row.baseline}%` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <span
          className={cn(
            "inline-flex items-center justify-center shrink-0 rounded-full px-2 py-0.5 font-bold whitespace-nowrap",
            row.usesBaseline ? "bg-muted text-ink-600" : "bg-primary-soft text-primary",
          )}
        >
          {row.scope}
        </span>
      </div>
    </li>
  );
}
