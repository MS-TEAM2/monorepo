"use client";

import NumberFlow from "@number-flow/react";

import { formatMan } from "@/lib/mock/startup/calc";

/**
 * 값이 바뀔 때 자릿수가 굴러가며 바뀌는 숫자 (@number-flow/react). 월세 슬라이더처럼 입력에 따라 결과가 바뀌는 곳에 쓴다.
 * 동작 줄이기 설정을 따르고, 화면 낭독기에는 최종 값만 읽힌다.
 */
export function AnimatedPercent({ value, digits = 1 }: { value: number; digits?: number }) {
  return (
    <NumberFlow
      value={value}
      format={{ minimumFractionDigits: digits, maximumFractionDigits: digits }}
      suffix="%"
      willChange
    />
  );
}

/**
 * 원 단위 금액을 `1,167만원` 꼴로 굴린다. 1억 이상이면 억 단위 글(formatMan)을 그대로 보여 준다(자릿수 모양이 달라서).
 */
export function AnimatedMan({ krw, signed = false }: { krw: number | null | undefined; signed?: boolean }) {
  if (krw === null || krw === undefined || Number.isNaN(krw)) return <>-</>;
  const man = Math.round(krw / 1e4);
  if (Math.abs(man) >= 10000) return <>{formatMan(krw, { showSign: signed })}</>;
  return (
    <NumberFlow
      value={man}
      format={{ useGrouping: true, signDisplay: signed ? "exceptZero" : "auto" }}
      locales="ko-KR"
      suffix="만원"
      willChange
    />
  );
}
