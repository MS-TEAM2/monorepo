/**
 * 화면 시안(SCRUM-191)용 계산. 매장 좌표·상권 지표·생존확률은 예시 값을 만들어 내는 것이고 실제 모델이 아니다.
 * 손익(calcProfit)과 중도 종료 손실(calcLoss)은 Notion 기획서 7장 산식을 따른다.
 */
import { MAP_SCALE, MAP_SIZE, META, STORE_NAMES, TIME_SLOTS } from "@/lib/mock/startup/data";
import { RATE_SCALE, calculateProfit, supplyRent } from "@/lib/profit";
import type {
  Category,
  CostParams,
  DongSummary,
  LossResult,
  Neighborhood,
  ProfitResult,
  Store,
} from "@/lib/mock/startup/types";

/** 5건 미만은 구간으로 표시한다 (기획서 S03) */
export function formatCount(count: number): string {
  if (count <= 0) return "0건";
  if (count < 5) return "5건 미만";
  return `${count.toLocaleString("ko-KR")}건`;
}

/** 원 → 만원 표시. showSign이면 양수에 + */
export function formatMan(krw: number | null | undefined, { showSign = false } = {}): string {
  if (krw === null || krw === undefined || Number.isNaN(krw)) return "-";
  const man = Math.round(krw / 1e4);
  const text = formatManAmount(Math.abs(man));
  if (man < 0) return `-${text}`;
  return showSign && man > 0 ? `+${text}` : text;
}

/** 만원 단위 금액을 읽기 쉽게 쓴다. 1억 이상이면 억과 만원을 나눈다. 예: 15000 → "1억 5,000만원", 10000 → "1억원" */
export function formatManAmount(man: number): string {
  const sign = man < 0 ? "-" : "";
  const abs = Math.round(Math.abs(man));
  const eok = Math.floor(abs / 10000);
  const rest = abs % 10000;
  if (eok === 0) return `${sign}${rest.toLocaleString("ko-KR")}만원`;
  if (rest === 0) return `${sign}${eok.toLocaleString("ko-KR")}억원`;
  return `${sign}${eok.toLocaleString("ko-KR")}억 ${rest.toLocaleString("ko-KR")}만원`;
}

/** 같은 입력이면 항상 같은 수열을 주는 난수 (예시 매장 배치용) */
function seededRandom(seed: string): () => number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index++) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x1000193);
  }
  return () => {
    let value = Math.imul((hash += 0x6d2b79f5) ^ (hash >>> 15), 1 | hash);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 0x100000000;
  };
}

/** 동네·업종별 예시 매장 (영업 중 + 1년 내 폐업) */
export function generateStores(neighborhood: Neighborhood, category: Category): Store[] {
  const random = seededRandom(`${neighborhood.dongCode}-${category.id}-v3`);
  const names = STORE_NAMES[category.id] ?? STORE_NAMES.cafe ?? [];
  const activeTotal = Math.round(38 * neighborhood.densityFactor + 14 * random());
  const closedTotal = Math.round(11 * neighborhood.densityFactor + 7 * random());
  const stores: Store[] = [];
  const inside = (x: number, y: number) => x >= 30 && x <= MAP_SIZE.width - 30 && y >= 30 && y <= MAP_SIZE.height - 30;

  for (let index = 0; index < activeTotal; index++) {
    const near = random() < 0.62;
    const angle = random() * Math.PI * 2;
    const distance = near ? 45 + 580 * random() : 520 + 980 * random();
    const x = MAP_SIZE.width / 2 + Math.cos(angle) * distance * MAP_SCALE;
    const y = MAP_SIZE.height / 2 + Math.sin(angle) * distance * MAP_SCALE;
    if (!inside(x, y)) continue;
    const licenseYear = 2015 + Math.floor(12 * random());
    const openedWithin1y = licenseYear === 2026 || (licenseYear === 2025 && random() > 0.72);
    const base = names[index % names.length] ?? "가게";
    const suffix =
      index >= names.length
        ? ` ${neighborhood.shortName}${Math.floor(index / names.length) + 1}호점`
        : ` ${neighborhood.shortName}점`;
    stores.push({
      id: `act-${neighborhood.dongCode}-${category.id}-${index}`,
      status: "active",
      name: `${base}${suffix}`,
      categoryLabel: category.label,
      categoryId: category.id,
      licenseYear,
      openedWithin1y,
      x: Number(x.toFixed(1)),
      y: Number(y.toFixed(1)),
    });
  }
  for (let index = 0; index < closedTotal; index++) {
    const angle = random() * Math.PI * 2;
    const distance = 55 + 1240 * random();
    const x = MAP_SIZE.width / 2 + Math.cos(angle) * distance * MAP_SCALE;
    const y = MAP_SIZE.height / 2 + Math.sin(angle) * distance * MAP_SCALE;
    if (!inside(x, y)) continue;
    stores.push({
      id: `cls-${neighborhood.dongCode}-${category.id}-${index}`,
      status: "closed_1y",
      name: `${category.label.slice(0, 1)}*가게 ${index + 1}`,
      categoryLabel: category.label,
      categoryId: category.id,
      x: Number(x.toFixed(1)),
      y: Number(y.toFixed(1)),
    });
  }
  return stores;
}

/** 행정동 집계 예시 (유동인구, 추정매출, 개폐업률, 프랜차이즈 비중) */
export function buildDongSummary(neighborhood: Neighborhood, category: Category): DongSummary {
  const avgSalesMan = Math.round(category.avgSalesBase * neighborhood.salesMultiplier);
  const openRate = Number(Math.max(0.8, category.openRateBase + 0.6 * neighborhood.turnoverAdj).toFixed(1));
  const closeRate = Number(Math.max(0.7, category.closeRateBase + 0.55 * neighborhood.turnoverAdj).toFixed(1));
  const franchiseRatio = Number(
    Math.min(78, Math.max(8, category.franchiseBase + (neighborhood.dongCode === "11680640" ? 4.2 : -1.5))).toFixed(1),
  );
  const similarStoreDenominator = Math.max(
    18,
    Math.round(neighborhood.similarStoreBase * (category.id === "cafe" || category.id === "korean" ? 1.05 : 0.65)),
  );
  const timeSlots = TIME_SLOTS.map((slot, index) => ({ slot, pct: neighborhood.timeDist[index] ?? 0 }));
  const peak = Math.max(...timeSlots.map((slot) => slot.pct));
  return {
    quarter: META.commercialQuarter,
    floatingPopDaily: neighborhood.floatingPopDaily,
    timeSlots,
    peakSlot: timeSlots.find((slot) => slot.pct === peak)?.slot ?? "17-21",
    avgSalesMan,
    similarStoreDenominator,
    openRate,
    closeRate,
    franchiseRatio,
  };
}

type ProfitInput = Pick<
  CostParams,
  | "rentKrw"
  | "maintenanceKrw"
  | "rentVatSeparate"
  | "laborKrw"
  | "otherFixedKrw"
  | "variableCostRatePct"
  | "expectedSalesKrw"
>;

/**
 * 손익분기·월손익·손익분기 월세 (기획서 7장 손익).
 * 계산은 백엔드와 같은 `lib/profit.ts`에 맡기고 화면이 쓰는 모양으로만 바꾼다 (SCRUM-130).
 * `부가세 별도`를 켜면 적은 월세가 공급가, 끄면 부가세 포함 금액이라 공급가로 환산한다.
 */
export function calcProfit(raw: ProfitInput): ProfitResult {
  // lib/profit 은 원 단위 정수만 받는다. 화면에서 만든 값에 소수가 섞여도 계산이 멈추지 않게 맞춘다
  const won = (value: number) => Math.max(0, Math.round(value));
  const input = {
    ...raw,
    rentKrw: won(raw.rentKrw),
    maintenanceKrw: won(raw.maintenanceKrw),
    laborKrw: won(raw.laborKrw),
    otherFixedKrw: won(raw.otherFixedKrw),
    expectedSalesKrw: raw.expectedSalesKrw === null ? null : won(raw.expectedSalesKrw),
  };
  const otherFixed = input.maintenanceKrw + input.laborKrw + input.otherFixedKrw;
  const ratePct = Math.min(95, Math.max(0, input.variableCostRatePct));
  const variableCostRate = Math.round(ratePct * 100) / RATE_SCALE;
  const sales = input.expectedSalesKrw;
  const hasExpectedSales = sales !== null && sales > 0;
  const rentVatIncluded = !input.rentVatSeparate;
  const result = calculateProfit({
    monthly_rent: input.rentKrw,
    rent_vat_included: rentVatIncluded,
    management_fee: input.maintenanceKrw,
    labor_cost: input.laborKrw,
    other_fixed_cost: input.otherFixedKrw,
    variable_cost_rate: variableCostRate,
    expected_monthly_sales: hasExpectedSales ? sales : null,
  });
  const effectiveRentKrw = supplyRent(input.rentKrw, rentVatIncluded);
  return {
    monthlyFixedCostKrw: effectiveRentKrw + otherFixed,
    effectiveRentKrw,
    bepSalesKrw: result.break_even_sales,
    expectedMonthlyProfitKrw: result.monthly_profit,
    affordableRentKrw: result.affordable_rent,
    marginRatio: 1 - variableCostRate,
    isDeficitWithoutRent: result.affordable_rent !== null && result.affordable_rent < 0,
    hasExpectedSales,
  };
}

/** 중도 종료 시 예상 손실 (기획서 7장, 보수적 가정) */
export function calcLoss(input: CostParams): LossResult {
  const rent = input.rentKrw * (input.rentVatSeparate ? 1.1 : 1);
  const otherFixed = input.maintenanceKrw + input.laborKrw + input.otherFixedKrw;
  const marginRatio = 1 - Math.min(95, Math.max(0, input.variableCostRatePct)) / 100;
  const sales = input.expectedSalesKrw;
  const hasSales = sales !== null && sales > 0;
  const escalation = Math.max(0, input.annualEscalationPct) / 100;
  const rentAt = (month: number) => rent * Math.pow(1 + escalation, Math.floor((month - 1) / 12));

  let operatingLoss = 0;
  if (hasSales) {
    const contribution = sales * marginRatio;
    for (let month = 1; month <= input.exitMonth; month++) {
      const profit = contribution - (rentAt(month) + otherFixed);
      if (profit < 0) operatingLoss += Math.abs(profit);
    }
  }
  let postExitRent = 0;
  for (let month = input.exitMonth + 1; month <= input.exitMonth + input.remainingObligationMonths; month++) {
    postExitRent += rentAt(month) + input.maintenanceKrw;
  }
  const sunkInitial = input.keyMoneyKrw + input.facilityCostKrw;
  const obligation = input.penaltyOverlapsRent
    ? Math.max(postExitRent, input.penaltyKrw)
    : postExitRent + input.penaltyKrw;
  return {
    totalConservativeLossKrw: Math.round(sunkInitial + operatingLoss + obligation + input.restorationKrw),
    sunkInitialKrw: Math.round(sunkInitial),
    cumulativeOperatingLossKrw: Math.round(operatingLoss),
    postExitRentBurdenKrw: Math.round(postExitRent),
    penaltyKrw: Math.round(input.penaltyKrw),
    restorationKrw: Math.round(input.restorationKrw),
    penaltyOverlapsRent: input.penaltyOverlapsRent,
    hasSales,
  };
}
