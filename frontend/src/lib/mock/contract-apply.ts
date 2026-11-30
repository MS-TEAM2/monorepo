/**
 * A18 예시 응답의 계산. 실제 서비스 값은 서버(backend/app/contracts/service.py 의 plan_application,
 * backend/app/diagnoses/calculations.py 의 estimate_loss)만 계산한다. 화면에서 부르지 않는다.
 * 손실 계산은 서버와 같이 docs/test-cases/loss.json 을 통과해야 한다.
 */

import type { ContractApplication, ContractApplyRequest } from "@/lib/api/contracts";
import { ApiError } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";
import { calculateProfit, RATE_SCALE, rateToBasis, supplyRent, type ProfitInput } from "@/lib/profit";

type Exit = ContractApplyRequest["exit"];
type TermKey = components["schemas"]["ContractTerm"]["term_key"];
export type ConfirmedValue = components["schemas"]["ContractTerm"]["confirmed_value"];
export type DiagnosisCosts = components["schemas"]["DiagnosisDetailResponse"]["costs"];

export type ContractExitTerms = {
  restoration_cost: number | null;
  penalty_amount: number | null;
  penalty_covers_remaining_rent: boolean | null;
  rent_increase_rate: number | null;
};

export type LossInput = {
  costs: ProfitInput;
  key_money: number;
  facility_cost: number;
  exit: Exit;
  contract: ContractExitTerms | null;
};

/** n개월째 월세 = 첫해 공급가 × (1 + 연 인상률)^(올림(n/12) − 1) 을 원 단위로 반올림 */
function rentForMonth(firstYearRent: number, increaseBasis: number, month: number): bigint {
  let numerator = BigInt(firstYearRent);
  let denominator = BigInt(1);
  for (let year = 0; year < Math.floor((month - 1) / 12); year += 1) {
    numerator *= BigInt(RATE_SCALE + increaseBasis);
    denominator *= BigInt(RATE_SCALE);
  }
  return (numerator * BigInt(2) + denominator) / (denominator * BigInt(2));
}

export function estimateLoss({ costs, key_money, facility_cost, exit, contract }: LossInput): {
  estimated_loss: number | null;
  assumptions: string[];
} {
  const sales = costs.expected_monthly_sales;
  if (sales === null) return { estimated_loss: null, assumptions: [] };

  const assumptions = ["권리금과 시설비를 회수하지 못함", "보증금은 전액 반환"];
  const rate = contract?.rent_increase_rate ?? null;
  const increaseBasis = rate === null ? 0 : rateToBasis(rate, "인상률");
  const firstYearRent = supplyRent(costs.monthly_rent, costs.rent_vat_included);
  const scale = BigInt(RATE_SCALE);
  const zero = BigInt(0);
  const fixedWithoutRent = BigInt(costs.management_fee + costs.labor_cost + costs.other_fixed_cost);
  const contribution = BigInt(sales) * BigInt(RATE_SCALE - rateToBasis(costs.variable_cost_rate));

  // 영업이익은 손실과 상계하지 않는다. RATE_SCALE 배 한 값으로 더하고 마지막에 한 번만 반올림한다
  let operatingLoss = zero;
  for (let month = 1; month <= exit.month; month += 1) {
    const loss = (rentForMonth(firstYearRent, increaseBasis, month) + fixedWithoutRent) * scale - contribution;
    if (loss > zero) operatingLoss += loss;
  }
  let remaining = zero;
  for (let month = exit.month + 1; month <= exit.month + exit.obligation_months; month += 1) {
    remaining += rentForMonth(firstYearRent, increaseBasis, month) + BigInt(costs.management_fee);
  }

  let restoration = exit.restoration_cost ?? contract?.restoration_cost ?? null;
  if (restoration === null) {
    restoration = 0;
    assumptions.push("원상복구비 0으로 가정");
  }
  const penalty = exit.penalty_amount ?? contract?.penalty_amount ?? null;
  const covers = exit.penalty_covers_remaining_rent ?? contract?.penalty_covers_remaining_rent ?? null;
  let obligation = remaining;
  if (penalty === null) {
    assumptions.push("위약금 0으로 가정");
  } else if (covers === false) {
    obligation = remaining + BigInt(penalty);
  } else {
    // 위약금이 남은 월세를 포함하거나 포함 여부를 모르면 큰 값만 쓴다
    if (BigInt(penalty) > remaining) obligation = BigInt(penalty);
    if (covers === null && penalty > 0) {
      assumptions.push("위약금이 남은 월세를 포함하는지 확인 필요(큰 값만 반영)");
    }
  }

  const other = BigInt(key_money) + BigInt(facility_cost) + obligation + BigInt(restoration);
  const total = operatingLoss + other * scale;
  return { estimated_loss: Number((total * BigInt(2) + scale) / (scale * BigInt(2))), assumptions };
}

/** 조건 키 순서(테이블 정의서). `term_changes` 는 이 순서다 */
const TERM_ORDER: readonly TermKey[] = [
  "deposit",
  "monthly_rent",
  "management_fee",
  "rent_vat_included",
  "start_date",
  "end_date",
  "annual_increase_rate",
  "early_termination",
  "restoration",
];
const NOT_AFFECTING_PROFIT: readonly TermKey[] = ["deposit", "start_date", "end_date"];

/** 확인한 값. 확인하지 않은 조건은 넣지 않는다 */
export type ConfirmedTerms = ReadonlyMap<TermKey, NonNullable<ConfirmedValue>>;

/** 서버 A18 처럼 인상률을 소수 넷째 자리로 반올림하고, 100% 는 422 다 */
function increaseRate(value: ConfirmedValue | undefined): number | null {
  if (typeof value !== "number") return null;
  const rate = Math.round(Number((value * RATE_SCALE).toFixed(6))) / RATE_SCALE;
  if (rate >= 1) throw new ApiError("validation", 422, "validation_error");
  return rate;
}

/** before 는 진단 입력과 직접 입력한 종료 값만, after 는 확인한 계약값도 쓴다 */
export function planApplication(
  diagnosis: DiagnosisCosts,
  confirmed: ConfirmedTerms,
  exit: Exit,
): Omit<ContractApplication, "simulation_id" | "created_at"> {
  const rent = confirmed.get("monthly_rent");
  const vat = confirmed.get("rent_vat_included");
  const management = confirmed.get("management_fee");
  const costs: DiagnosisCosts = {
    ...diagnosis,
    monthly_rent: typeof rent === "number" ? rent : diagnosis.monthly_rent,
    rent_vat_included: typeof vat === "boolean" ? vat : diagnosis.rent_vat_included,
    management_fee: typeof management === "number" ? management : diagnosis.management_fee,
  };
  const early = confirmed.get("early_termination");
  const restoration = confirmed.get("restoration");
  const termination = typeof early === "object" && "allowed" in early ? early : null;
  const contract: ContractExitTerms = {
    restoration_cost:
      typeof restoration === "object" && "estimated_cost" in restoration ? restoration.estimated_cost : null,
    penalty_amount: termination?.penalty_amount ?? null,
    penalty_covers_remaining_rent: termination?.penalty_covers_remaining_rent ?? null,
    rent_increase_rate: increaseRate(confirmed.get("annual_increase_rate")),
  };

  const calculate = (input: DiagnosisCosts, terms: ContractExitTerms | null) => {
    const profit = calculateProfit(input);
    const loss = estimateLoss({
      costs: input,
      key_money: diagnosis.key_money,
      facility_cost: diagnosis.facility_cost,
      exit,
      contract: terms,
    });
    return {
      snapshot: {
        monthly_rent: supplyRent(input.monthly_rent, input.rent_vat_included),
        break_even_sales: profit.break_even_sales,
        monthly_profit: profit.monthly_profit,
        estimated_loss: loss.estimated_loss,
      },
      assumptions: loss.assumptions,
    };
  };
  const before = calculate(diagnosis, null);
  const after = calculate(costs, contract);

  const inDiagnosis: Partial<Record<TermKey, number | boolean>> = {
    deposit: diagnosis.deposit,
    monthly_rent: diagnosis.monthly_rent,
    management_fee: diagnosis.management_fee,
    rent_vat_included: diagnosis.rent_vat_included,
  };
  const termChanges = TERM_ORDER.flatMap((term_key) => {
    const value = confirmed.get(term_key);
    const original = inDiagnosis[term_key] ?? null;
    if (value === undefined || value === original) return [];
    return [{ term_key, before: original, after: value, affects_profit: !NOT_AFFECTING_PROFIT.includes(term_key) }];
  });

  return {
    before: before.snapshot,
    after: after.snapshot,
    term_changes: termChanges,
    assumptions: [
      ...after.assumptions,
      ...(typeof rent === "number" && typeof vat !== "boolean" ? ["월세의 부가세 포함 여부는 진단 입력을 따름"] : []),
      "종료 시점과 남은 의무 개월 수는 전후 같음",
    ],
    exit: {
      month: exit.month,
      obligation_months: exit.obligation_months,
      restoration_cost: exit.restoration_cost ?? null,
      penalty_amount: exit.penalty_amount ?? null,
      penalty_covers_remaining_rent: exit.penalty_covers_remaining_rent ?? null,
    },
  };
}
