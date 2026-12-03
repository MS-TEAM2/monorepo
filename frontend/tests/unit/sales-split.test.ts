import { describe, expect, it } from "vitest";

import { calcProfit } from "@/lib/mock/startup/calc";
import { salesKrwFrom, salesSplit } from "@/lib/sales-split";

/** 예시 결과 입력값(만원): 월세 200(부가세 별도 아님), 관리비 20, 인건비 300, 기타 100, 변동비율 40%, 예상 매출 1,500 */
const profitAt = (rentMan: number, salesMan: number | null = 1500) =>
  calcProfit({
    rentKrw: rentMan * 1e4,
    maintenanceKrw: 20e4,
    rentVatSeparate: true,
    laborKrw: 300e4,
    otherFixedKrw: 100e4,
    variableCostRatePct: 40,
    expectedSalesKrw: salesMan === null ? null : salesMan * 1e4,
  });

describe("예상 월매출 구성 색 막대", () => {
  it("월세 → 재료비 등 → 인건비·관리비 등 → 남는 돈 순서로 나눈다", () => {
    const split = salesSplit(profitAt(200), 1500e4);

    expect(split?.parts.map((part) => [part.label, part.krw])).toEqual([
      ["월세", 200e4],
      ["재료비 등", 600e4],
      ["인건비·관리비 등", 420e4],
      ["남는 돈", 280e4],
    ]);
    expect(split?.shortfallKrw).toBe(0);
    const totalPct = split?.parts.reduce((sum, part) => sum + part.pct, 0) ?? 0;
    expect(totalPct).toBeCloseTo(100);
  });

  it("남는 돈은 위 예상 월손익 칸과 같은 값이다", () => {
    const profit = profitAt(200);
    const split = salesSplit(profit, 1500e4);

    expect(split?.parts.at(-1)?.krw).toBe(profit.expectedMonthlyProfitKrw);
  });

  it("적자면 남는 돈을 빼고, 비용 전체를 100으로 보고 모자란 금액을 알린다", () => {
    const split = salesSplit(profitAt(600), 1500e4);

    expect(split?.parts.map((part) => part.key)).toEqual(["rent", "variable", "otherFixed"]);
    expect(split?.shortfallKrw).toBe(120e4);
    expect(split?.parts[0]?.pct).toBeCloseTo((600 / 1620) * 100);
  });

  it("예상 월매출이 없으면 보여 주지 않는다", () => {
    expect(salesSplit(profitAt(200, null), null)).toBeNull();
    expect(salesKrwFrom("")).toBeNull();
    expect(salesKrwFrom("0")).toBeNull();
    expect(salesKrwFrom(" 1500 ")).toBe(1500e4);
  });
});
