import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { calcProfit } from "@/lib/mock/startup/calc";
import {
  calculateProfit,
  rateToBasis,
  roundHalfAway,
  supplyRent,
  type ProfitInput,
  type ProfitOutput,
} from "@/lib/profit";

/** 백엔드와 함께 쓰는 공통 시험 사례 (docs/test-cases/profit.json) */
type ProfitCase = { name: string; input: ProfitInput; expected: ProfitOutput };
const shared = JSON.parse(readFileSync(resolve(__dirname, "../../../docs/test-cases/profit.json"), "utf8")) as {
  cases: ProfitCase[];
};

describe("calculateProfit — 공통 시험 사례", () => {
  it("사례가 비어 있지 않다", () => {
    expect(shared.cases.length).toBeGreaterThan(0);
  });

  it.each(shared.cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    expect(calculateProfit(c.input)).toEqual(c.expected);
  });
});

describe("roundHalfAway", () => {
  it("0.5는 0에서 먼 쪽으로 올린다", () => {
    expect(roundHalfAway(5, 2)).toBe(3);
    expect(roundHalfAway(-5, 2)).toBe(-3);
    expect(roundHalfAway(-1, 2)).toBe(-1);
    expect(roundHalfAway(4, 3)).toBe(1);
  });

  it("큰 금액도 소수 오차 없이 나눈다", () => {
    // 100억 원 × 10,000 을 9,999 로 나누기
    expect(roundHalfAway(10_000_000_000 * 10_000, 9_999)).toBe(10_001_000_100);
  });

  it("정수가 아니거나 분모가 0 이하면 오류다", () => {
    expect(() => roundHalfAway(1.5, 2)).toThrow();
    expect(() => roundHalfAway(1, 0)).toThrow();
  });
});

describe("rateToBasis", () => {
  it("소수 넷째 자리까지 정수로 바꾼다", () => {
    expect(rateToBasis(0.4)).toBe(4000);
    expect(rateToBasis(0.3333)).toBe(3333);
  });

  it("넷째 자리를 넘거나 0–1 밖이면 오류다", () => {
    expect(() => rateToBasis(0.33333)).toThrow();
    expect(() => rateToBasis(1)).toThrow();
    expect(() => rateToBasis(-0.1)).toThrow();
  });
});

describe("supplyRent", () => {
  it("부가세 포함 월세만 공급가로 바꾼다", () => {
    expect(supplyRent(2_750_000, true)).toBe(2_500_000);
    expect(supplyRent(2_000_000, true)).toBe(1_818_182);
    expect(supplyRent(2_500_000, false)).toBe(2_500_000);
  });
});

describe("calcProfit (화면 예시 계산)", () => {
  const base = {
    rentKrw: 2_500_000,
    maintenanceKrw: 300_000,
    laborKrw: 3_000_000,
    otherFixedKrw: 1_200_000,
    variableCostRatePct: 40,
    expectedSalesKrw: 13_000_000,
  };

  it("부가세 별도로 적은 월세는 그대로 계산해 백엔드와 같다", () => {
    const result = calcProfit({ ...base, rentVatSeparate: true });
    expect(result.bepSalesKrw).toBe(11_666_667);
    expect(result.expectedMonthlyProfitKrw).toBe(800_000);
    expect(result.affordableRentKrw).toBe(3_300_000);
  });

  it("부가세 포함으로 적은 월세는 공급가로 환산한다 (월세를 올리지 않는다)", () => {
    const result = calcProfit({ ...base, rentKrw: 2_750_000, rentVatSeparate: false });
    expect(result.effectiveRentKrw).toBe(2_500_000);
    expect(result.bepSalesKrw).toBe(11_666_667);
  });

  it("예상 월매출이 없으면 손익분기만 계산한다", () => {
    const result = calcProfit({ ...base, rentVatSeparate: true, expectedSalesKrw: null });
    expect(result.hasExpectedSales).toBe(false);
    expect(result.expectedMonthlyProfitKrw).toBeNull();
    expect(result.affordableRentKrw).toBeNull();
  });
});
