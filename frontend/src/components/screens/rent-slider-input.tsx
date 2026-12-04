"use client";

import { useEffect, useRef, useState } from "react";

import { formatManAmount } from "@/lib/mock/startup/calc";
import { createSettler, type Settler } from "@/lib/settle";

/** 손을 멈춘 뒤 이만큼 움직이지 않으면 멈춘 것으로 보고 결과를 한 번 바꾼다 */
const SETTLE_IDLE_MS = 220;

type RentSliderInputProps = {
  /** 결과에 반영된 월세(만원). 버튼으로 바꾸면 슬라이더도 따라간다 */
  value: number;
  max: number;
  /** 손익분기 월세 표시(만원). 범위 밖이면 null */
  affordableMan: number | null;
  affordableNote: string;
  /** 멈췄을 때 결과(손익) 다시 계산 */
  onSettle: (rentMan: number) => void;
  /** 손을 놓았을 때 서버 계산(A13) */
  onCommit?: (rentMan: number) => void;
};

/**
 * 월세 슬라이더. 움직이는 동안은 이 컴포넌트 안에서만 값을 바꿔(손잡이·숫자) 화면 전체를 다시 그리지 않는다.
 * 손을 멈추거나 놓으면 그때 한 번 결과를 바꾸므로 숫자 애니메이션도 그때만 돈다.
 */
export function RentSliderInput({
  value,
  max,
  affordableMan,
  affordableNote,
  onSettle,
  onCommit,
}: RentSliderInputProps) {
  const [draft, setDraft] = useState(value);
  const [prevValue, setPrevValue] = useState(value);
  // 버튼(손익분기 월세로 맞추기·되돌리기)으로 바뀐 값은 바로 따라간다
  if (value !== prevValue) {
    setPrevValue(value);
    setDraft(value);
  }

  const onSettleRef = useRef(onSettle);
  const settlerRef = useRef<Settler<number> | null>(null);
  useEffect(() => {
    onSettleRef.current = onSettle;
  });
  useEffect(() => {
    const settler = createSettler<number>((rent) => onSettleRef.current(rent), SETTLE_IDLE_MS);
    settlerRef.current = settler;
    return () => {
      settler.cancel();
      settlerRef.current = null;
    };
  }, []);
  useEffect(() => settlerRef.current?.sync(value), [value]);

  const release = () => {
    const settled = settlerRef.current?.flush() ?? null;
    if (settled !== null) onCommit?.(settled);
  };

  const filledPct = (draft / max) * 100;
  const affordablePct = affordableMan === null ? null : Math.min(100, Math.max(0, (affordableMan / max) * 100));

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label htmlFor="rent-slider" className="text-sm font-bold text-ink-700">
          월세를 움직여 보세요
        </label>
        <span className="text-2xl font-extrabold text-brand tabular-nums">{formatManAmount(draft)}</span>
      </div>
      <div className="relative pt-6">
        {affordableMan !== null && affordablePct !== null && (
          <div style={{ left: `${affordablePct}%` }} className="pointer-events-none absolute top-0 z-10">
            {/* 표시는 위치 비율만큼 왼쪽으로 옮겨(0%면 그대로, 100%면 끝까지) 양 끝에서도 슬라이더 밖으로 넘치지 않는다. 선은 늘 값 위치에 둔다 */}
            <span
              style={{ transform: `translateX(-${affordablePct}%)` }}
              className="absolute top-0 left-0 inline-flex items-center justify-center rounded-full bg-success-500 px-2 py-0.5 text-xs font-bold whitespace-nowrap text-white tabular-nums"
            >
              손익분기 {formatManAmount(affordableMan)}
              {affordableNote}
            </span>
            <span className="absolute top-[22px] left-0 h-5 w-0.5 -translate-x-1/2 bg-success-500" />
          </div>
        )}
        <input
          id="rent-slider"
          type="range"
          min={0}
          max={max}
          step={10}
          value={draft}
          onChange={(e) => {
            const next = Number(e.target.value);
            setDraft(next);
            settlerRef.current?.push(next);
          }}
          // 손을 놓으면(마우스·터치·키보드) 바로 반영하고 서버 계산을 한 번 부른다
          onPointerUp={release}
          onTouchEnd={release}
          onKeyUp={release}
          onBlur={() => settlerRef.current?.flush()}
          aria-valuetext={formatManAmount(draft)}
          className="h-2.5 w-full cursor-pointer touch-pan-y appearance-none rounded-full accent-brand"
          style={{
            background: `linear-gradient(to right, var(--brand-400) ${filledPct}%, var(--muted) ${filledPct}%)`,
          }}
        />
        <div className="mt-1 flex justify-between text-xs text-ink-400 tabular-nums">
          <span>0만원</span>
          <span>{formatManAmount(max)}</span>
        </div>
      </div>
    </>
  );
}
