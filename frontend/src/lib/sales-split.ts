import type { ProfitResult } from "@/lib/mock/startup/types";

export type SalesSplitKey = "rent" | "variable" | "otherFixed" | "profit";

export type SalesSplitPart = {
  key: SalesSplitKey;
  label: string;
  krw: number;
  /** 막대에서 차지하는 비율(%). 적자면 매출이 아니라 전체 비용을 100으로 본다 */
  pct: number;
};

export type SalesSplit = {
  salesKrw: number;
  parts: SalesSplitPart[];
  /** 비용이 매출보다 많을 때 매달 모자라는 금액. 흑자면 0 */
  shortfallKrw: number;
};

const LABEL: Record<SalesSplitKey, string> = {
  rent: "월세",
  variable: "재료비 등",
  otherFixed: "인건비·관리비 등",
  profit: "남는 돈",
};

/** 입력한 예상 월매출(만원 글자). 비었거나 0 이하면 null. 진단 계산(startup-provider)과 같은 규칙이다 */
export function salesKrwFrom(expectedSalesMan: string): number | null {
  const sales = expectedSalesMan.trim();
  if (sales === "" || Number(sales) <= 0) return null;
  return Math.max(0, Math.round(1e4 * (Number(sales) || 0)));
}

/**
 * 예상 월매출이 어디로 나가는지 (진단 결과 손익 색 막대). 월세를 맨 앞에 둔다.
 * 값은 손익 계산 결과(calcProfit)에서만 가져와 위 숫자 칸과 어긋나지 않게 한다.
 * 월세는 손익 계산과 같이 부가세를 뺀 값이다. 예상 월매출이 없으면 null.
 */
export function salesSplit(profit: ProfitResult, salesKrw: number | null): SalesSplit | null {
  if (!profit.hasExpectedSales || salesKrw === null || salesKrw <= 0 || profit.expectedMonthlyProfitKrw === null) {
    return null;
  }
  const rent = profit.effectiveRentKrw;
  const otherFixed = Math.max(0, profit.monthlyFixedCostKrw - rent);
  const variable = Math.max(0, Math.round(salesKrw * (1 - profit.marginRatio)));
  const monthly = profit.expectedMonthlyProfitKrw;
  const amounts: [SalesSplitKey, number][] = [
    ["rent", rent],
    ["variable", variable],
    ["otherFixed", otherFixed],
  ];
  if (monthly > 0) amounts.push(["profit", monthly]);
  const total = Math.max(salesKrw, rent + variable + otherFixed);
  return {
    salesKrw,
    parts: amounts.map(([key, krw]) => ({
      key,
      label: LABEL[key],
      krw,
      pct: total > 0 ? (krw / total) * 100 : 0,
    })),
    shortfallKrw: monthly < 0 ? -monthly : 0,
  };
}
