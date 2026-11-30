/**
 * 월세 손익 계산 (브라우저). 기획서 7번과 API 명세서 A09의 "손익 계산 공통 규칙"을 따른다 (SCRUM-130).
 * 백엔드 `backend/app/diagnoses/calculations.py`와 같은 산식이고, 양쪽 모두 `docs/test-cases/profit.json`을 통과해야 한다.
 *
 * - 금액은 원 단위 정수다. 부가세 포함 월세는 1.1로 나눠 공급가로 바꾸고 바로 반올림한다.
 * - 변동비율은 10,000을 곱한 정수로 바꿔 정수로만 계산하고 마지막 결과만 반올림한다.
 * - 반올림은 0.5를 0에서 먼 쪽으로 올린다(-2.5 → -3). Math.round 는 -2.5 → -2 라서 쓰지 않는다.
 * - 큰 금액을 나눌 때 소수 오차가 나지 않게 나눗셈은 BigInt 로 한다.
 */

export const RATE_SCALE = 10_000;

/** 필드 이름은 A09 `costs`와 같다. 금액은 원, 변동비율은 0–1 */
export type ProfitInput = {
  monthly_rent: number;
  rent_vat_included: boolean;
  management_fee: number;
  labor_cost: number;
  other_fixed_cost: number;
  variable_cost_rate: number;
  expected_monthly_sales: number | null;
};

/** 필드 이름은 A11 `simulation`과 같다 */
export type ProfitOutput = {
  break_even_sales: number;
  /** 예상 월매출이 없으면 null */
  monthly_profit: number | null;
  /** 부가세를 뺀 공급가. 음수면 "월세가 없어도 적자"이며 0으로 바꾸지 않는다. 예상 월매출이 없으면 null */
  affordable_rent: number | null;
};

/** numerator / denominator 를 0.5에서 0과 먼 쪽으로 반올림한 정수. 두 값 모두 정수여야 한다 */
export function roundHalfAway(numerator: number, denominator: number): number {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator)) {
    throw new Error("정수만 나눌 수 있습니다");
  }
  if (denominator <= 0) throw new Error("분모는 양수여야 합니다");
  // tsconfig 대상(ES2017)이 BigInt 리터럴(2n)을 지원하지 않아 BigInt()로 만든다
  const zero = BigInt(0);
  const two = BigInt(2);
  const n = BigInt(numerator);
  const d = BigInt(denominator);
  const abs = n < zero ? -n : n;
  const rounded = (abs * two + d) / (d * two);
  return Number(n < zero ? -rounded : rounded);
}

/** 0.4 → 4000. 소수 넷째 자리를 넘거나 0 이상 1 미만이 아니면 오류 */
export function rateToBasis(rate: number, name = "변동비율"): number {
  const scaled = rate * RATE_SCALE;
  const basis = Math.round(scaled);
  // 0.3333 * 10000 = 3332.9999999999995 처럼 소수 표현 오차만 허용한다
  if (!Number.isFinite(scaled) || Math.abs(scaled - basis) > 1e-6) {
    throw new Error(`${name}은 소수 넷째 자리까지입니다`);
  }
  // 1 이상이면 손익분기 매출의 분모가 0 이하가 된다. 0.95 상한은 입력 검증이 맡는다
  if (basis < 0 || basis >= RATE_SCALE) throw new Error(`${name}은 0 이상 1 미만이어야 합니다`);
  return basis;
}

/** 부가세 포함 월세를 공급가로 바꾼다(일반과세자 기준). 관리비 등은 바꾸지 않는다 */
export function supplyRent(monthlyRent: number, vatIncluded: boolean): number {
  return vatIncluded ? roundHalfAway(monthlyRent * 10, 11) : monthlyRent;
}

export function calculateProfit(costs: ProfitInput): ProfitOutput {
  const rent = supplyRent(costs.monthly_rent, costs.rent_vat_included);
  const fixedWithoutRent = costs.management_fee + costs.labor_cost + costs.other_fixed_cost;
  const fixed = rent + fixedWithoutRent;
  const margin = RATE_SCALE - rateToBasis(costs.variable_cost_rate);

  // 손익분기 매출 = 월 고정비 / (1 - 변동비율)
  const breakEvenSales = roundHalfAway(fixed * RATE_SCALE, margin);

  const sales = costs.expected_monthly_sales;
  if (sales === null) return { break_even_sales: breakEvenSales, monthly_profit: null, affordable_rent: null };

  // 예상 월매출 × (1 - 변동비율)을 RATE_SCALE 배 한 값
  const contribution = sales * margin;
  return {
    break_even_sales: breakEvenSales,
    monthly_profit: roundHalfAway(contribution - fixed * RATE_SCALE, RATE_SCALE),
    affordable_rent: roundHalfAway(contribution - fixedWithoutRent * RATE_SCALE, RATE_SCALE),
  };
}
