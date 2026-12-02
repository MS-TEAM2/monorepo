import type { components } from "@/lib/api/schema";
import { INITIAL_FORM } from "@/lib/mock/startup/data";
import type { FormState } from "@/lib/mock/startup/types";

/**
 * 진단 입력의 비용 칸 검증과 API 요청 값 만들기 (스펙 specs/rent-profit R1·R2, 기획서 S04, SCRUM-129).
 * 화면은 만원·% 로 받고, API(A09 DiagnosisCostsInput)에는 원 단위 정수와 0–0.95 소수로 보낸다.
 */

export type DiagnosisCostsInput = components["schemas"]["DiagnosisCostsInput"];

export type CostField =
  | "areaM2"
  | "depositMan"
  | "rentMan"
  | "maintenanceMan"
  | "laborMan"
  | "otherFixedMan"
  | "variableCostRate"
  | "expectedSalesMan"
  | "keyMoneyMan"
  | "facilityCostMan";

export type CostErrors = Partial<Record<CostField, string>>;

/** API 금액 상한 100억 원 (openapi.yaml DiagnosisCostsInput maximum) */
export const MAX_AMOUNT_WON = 10_000_000_000;
const WON_PER_MAN = 10_000;
export const AREA_RANGE = { min: 1, max: 1000 } as const;
export const VARIABLE_RATE_MAX_PCT = 95;

const MONEY_FIELDS = [
  "depositMan",
  "rentMan",
  "maintenanceMan",
  "laborMan",
  "otherFixedMan",
  "expectedSalesMan",
  "keyMoneyMan",
  "facilityCostMan",
] as const satisfies readonly CostField[];

/** 0원이면 안 되는 필수 금액 칸 */
const POSITIVE_MONEY_FIELDS = ["rentMan", "laborMan", "otherFixedMan"] as const satisfies readonly CostField[];

/** 비워 두면 안 되는 칸과 비었을 때 문구 (기획서 S04: 월세·인건비·기타 고정비·변동비율) */
export const REQUIRED_FIELDS = {
  rentMan: "월세를 적어 주세요.",
  laborMan: "월 인건비를 적어 주세요.",
  otherFixedMan: "기타 고정비를 적어 주세요.",
  variableCostRate: "변동비율을 적어 주세요.",
} as const satisfies Partial<Record<CostField, string>>;

/** 만원 입력을 원 단위 정수로 바꾼다. 빈 칸은 0 */
export function manToWon(value: string): number {
  const trimmed = value.trim();
  if (trimmed === "") return 0;
  return Math.round(Number(trimmed) * WON_PER_MAN);
}

/** % 입력을 0–1 소수로 바꾼다. API는 소수 넷째 자리까지 받는다 */
export function pctToRate(value: string): number {
  return Math.round(Number(value.trim()) * 100) / 10_000;
}

/** 원 단위 금액을 만원 입력으로 바꾼다 */
export function wonToMan(won: number): string {
  return String(won / WON_PER_MAN);
}

/** 0–1 소수를 % 입력으로 바꾼다. 소수 넷째 자리까지의 값이라 % 는 둘째 자리까지다 */
export function rateToPct(rate: number): string {
  return String(Math.round(rate * 10_000) / 100);
}

function readNumber(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : Number.NaN;
}

/** 칸별 오류 문구. 오류가 없으면 빈 객체 */
export function validateCostForm(form: FormState): CostErrors {
  const errors: CostErrors = {};

  for (const [field, message] of Object.entries(REQUIRED_FIELDS) as [keyof typeof REQUIRED_FIELDS, string][]) {
    if (form[field].trim() === "") errors[field] = message;
  }

  for (const field of MONEY_FIELDS) {
    const number = readNumber(form[field]);
    if (number === null) continue;
    if (Number.isNaN(number) || number < 0) errors[field] = "0 이상의 숫자로 적어 주세요.";
    else if (manToWon(form[field]) > MAX_AMOUNT_WON) errors[field] = "100억 원 이하로 적어 주세요.";
  }

  // 필수 금액 칸은 0원이면 넘어가지 않는다. 월세는 기획서 S04(1원 이상), 인건비·기타 고정비는 팀 결정(2026-11-30)
  for (const field of POSITIVE_MONEY_FIELDS) {
    if (readNumber(form[field]) !== null && !errors[field] && manToWon(form[field]) < 1) {
      errors[field] = "0원보다 큰 금액을 적어 주세요.";
    }
  }

  const rate = readNumber(form.variableCostRate);
  if (rate !== null && (Number.isNaN(rate) || rate < 0 || rate > VARIABLE_RATE_MAX_PCT)) {
    errors.variableCostRate = `0에서 ${VARIABLE_RATE_MAX_PCT} 사이로 적어 주세요.`;
  }

  const area = readNumber(form.areaM2);
  if (area !== null && (Number.isNaN(area) || area < AREA_RANGE.min || area > AREA_RANGE.max)) {
    errors.areaM2 = `면적은 ${AREA_RANGE.min}~${AREA_RANGE.max.toLocaleString("ko-KR")}㎡로 적어 주세요.`;
  }

  return errors;
}

/**
 * 검증을 통과한 입력을 A09 요청의 `costs` 로 바꾼다.
 * 체크박스 `부가세(10%) 별도`를 켜면 적은 월세가 공급가라 rent_vat_included 는 false 다.
 * 끄면 부가세 포함 금액으로 보고 서버가 공급가로 환산한다(일반과세자 기준).
 */
export function toDiagnosisCostsInput(form: FormState): DiagnosisCostsInput {
  const sales = form.expectedSalesMan.trim();
  return {
    deposit: manToWon(form.depositMan),
    monthly_rent: manToWon(form.rentMan),
    rent_vat_included: !form.rentVatSeparate,
    management_fee: manToWon(form.maintenanceMan),
    labor_cost: manToWon(form.laborMan),
    other_fixed_cost: manToWon(form.otherFixedMan),
    variable_cost_rate: pctToRate(form.variableCostRate),
    expected_monthly_sales: sales === "" ? null : manToWon(sales),
    key_money: manToWon(form.keyMoneyMan),
    facility_cost: manToWon(form.facilityCostMan),
  };
}

/**
 * 진단 입력 전체를 A09 요청으로 바꾼다 (SCRUM-125).
 * 위치는 고른 위치의 주소·좌표다(SCRUM-290). 면적을 비우면 보내지 않아 서버가 1년도 업종 기준선을 쓴다.
 */
export function toDiagnosisCreateRequest(input: {
  location: { address: string; lat: number; lng: number };
  categoryId: string;
  form: FormState;
}): components["schemas"]["DiagnosisCreateRequest"] {
  const area = readNumber(input.form.areaM2);
  return {
    address: input.location.address,
    lat: input.location.lat,
    lng: input.location.lng,
    category_id: input.categoryId,
    area_sqm: area === null || Number.isNaN(area) || area <= 0 ? null : area,
    costs: toDiagnosisCostsInput(input.form),
  };
}

/**
 * A11 응답의 면적·비용(저장한 원래 입력)을 화면 입력값으로 바꾼다 (SCRUM-223). `toDiagnosisCostsInput` 의 반대다.
 * 중도 종료 조건(인상률·종료 시점·위약금 등)은 응답에 없어 기본값을 쓴다.
 */
export function toDiagnosisFormState(
  detail: Pick<components["schemas"]["DiagnosisDetailResponse"], "area_sqm" | "costs">,
): FormState {
  const { costs } = detail;
  return {
    ...INITIAL_FORM,
    areaM2: detail.area_sqm === null ? "" : String(detail.area_sqm),
    depositMan: wonToMan(costs.deposit),
    rentMan: wonToMan(costs.monthly_rent),
    maintenanceMan: wonToMan(costs.management_fee),
    rentVatSeparate: !costs.rent_vat_included,
    laborMan: wonToMan(costs.labor_cost),
    otherFixedMan: wonToMan(costs.other_fixed_cost),
    variableCostRate: rateToPct(costs.variable_cost_rate),
    expectedSalesMan: costs.expected_monthly_sales === null ? "" : wonToMan(costs.expected_monthly_sales),
    keyMoneyMan: wonToMan(costs.key_money),
    facilityCostMan: wonToMan(costs.facility_cost),
  };
}
