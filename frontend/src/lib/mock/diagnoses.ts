import type {
  DiagnosisCreateRequest,
  DiagnosisDetail,
  DiagnosisListItem,
  SimulationCreateRequest,
  SimulationResponse,
} from "@/lib/api/diagnoses";
import { ApiError } from "@/lib/api/errors";
import { defineMock } from "@/lib/api/mock";
import { calculateProfit, type ProfitInput } from "@/lib/profit";

/** 예시 진단 ID. 화면 이동 확인에 같은 ID를 쓴다 (frontend-task 스킬) */
export const SAMPLE_DIAGNOSIS_ID = "00000000-0000-4000-8000-000000000001";

export const SAMPLE_DIAGNOSIS_LIST_ITEM: DiagnosisListItem = {
  id: SAMPLE_DIAGNOSIS_ID,
  address: "서울 마포구 양화로 160",
  category_id: "cafe",
  dong_name: "서교동",
  created_at: "2026-11-25T00:00:00Z",
  expires_at: "2026-12-25T00:00:00Z",
};

// A10: 로그인 필요. 예시로 진단 1건이 있다고 본다
defineMock("GET", "/api/v1/diagnoses", ({ authenticated }) => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  return { items: [SAMPLE_DIAGNOSIS_LIST_ITEM], next_cursor: null };
});

/**
 * 예시 생존 추정. ai_core/survival/examples.py(API 명세서 A11 예시)와 같은 값이고 실제 결과가 아니다.
 * 1년은 면적·자리 이력을 쓴 위치 조건 모델, 2·3년은 서울 같은 업종 기준선이다.
 */
const EXAMPLE_SURVIVAL: DiagnosisDetail["survival"] = {
  available: true,
  model_version: "example-v1",
  points: [
    {
      month: 12,
      method: "logistic",
      scope: "location_category",
      probability: 0.86,
      lower: 0.8,
      upper: 0.91,
      baseline: 0.84,
    },
    {
      month: 24,
      method: "km_baseline",
      scope: "seoul_category",
      probability: 0.69,
      lower: 0.61,
      upper: 0.76,
      baseline: 0.69,
    },
    {
      month: 36,
      method: "km_baseline",
      scope: "seoul_category",
      probability: 0.54,
      lower: 0.45,
      upper: 0.62,
      baseline: 0.54,
    },
  ],
  interval_level: null,
  sample_size: 100,
  reason: null,
};

const EXAMPLE_FACTORS: DiagnosisDetail["factors"] = [
  { name: "같은 위치의 1년 내 폐업 이력", direction: "risk", contribution: 0.03 },
];

/** 면적이 없으면 1년도 서울 같은 업종 기준선(스펙 R6). 요인은 기준선이면 빈 배열이다 */
function exampleSurvivalFor(areaSqm: number | null | undefined): Pick<DiagnosisDetail, "survival" | "factors"> {
  if (areaSqm) return { survival: EXAMPLE_SURVIVAL, factors: EXAMPLE_FACTORS };
  const points = EXAMPLE_SURVIVAL.points.map((point) =>
    point.month === 12
      ? {
          ...point,
          method: "km_baseline" as const,
          scope: "seoul_category" as const,
          probability: 0.84,
          lower: 0.79,
          upper: 0.88,
        }
      : point,
  );
  return { survival: { ...EXAMPLE_SURVIVAL, points }, factors: [] };
}

/** 예시 진단 상세. 생존 추정은 위 예시 값이다 */
export const SAMPLE_DIAGNOSIS_DETAIL: DiagnosisDetail = {
  id: SAMPLE_DIAGNOSIS_ID,
  address: SAMPLE_DIAGNOSIS_LIST_ITEM.address,
  lat: 37.5565,
  lng: 126.9236,
  category_id: SAMPLE_DIAGNOSIS_LIST_ITEM.category_id,
  dong_code: "11440660",
  dong_name: "서교동",
  gu_name: "마포구",
  area_sqm: 33,
  costs: {
    deposit: 30_000_000,
    monthly_rent: 2_500_000,
    rent_vat_included: false,
    management_fee: 300_000,
    labor_cost: 3_000_000,
    other_fixed_cost: 1_200_000,
    variable_cost_rate: 0.4,
    expected_monthly_sales: 13_000_000,
    key_money: 0,
    facility_cost: 0,
  },
  ...exampleSurvivalFor(33),
  simulation: {
    id: "00000000-0000-4000-8000-000000000002",
    source: "initial",
    break_even_sales: 11_666_667,
    monthly_profit: 800_000,
    affordable_rent: 3_300_000,
    estimated_loss: null,
    assumptions: [],
  },
  contracts: [],
  data_basis: { stores: null, commercial_quarter: null, population_quarter: null },
  created_at: SAMPLE_DIAGNOSIS_LIST_ITEM.created_at,
  expires_at: SAMPLE_DIAGNOSIS_LIST_ITEM.expires_at,
};

// A11: 로그인 필요. 예시 진단 ID 만 있고 나머지는 404
defineMock("GET", "/api/v1/diagnoses/{id}", ({ authenticated, path }) => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  if (!path.endsWith(`/${SAMPLE_DIAGNOSIS_ID}`)) throw new ApiError("not_found", 404, "not_found");
  return SAMPLE_DIAGNOSIS_DETAIL;
});

/** A13 예시 계산의 기준 비용. 예시 진단 상세(A11)의 저장된 입력과 같다 */
const SAMPLE_PROFIT_INPUT: ProfitInput = {
  monthly_rent: SAMPLE_DIAGNOSIS_DETAIL.costs.monthly_rent,
  rent_vat_included: SAMPLE_DIAGNOSIS_DETAIL.costs.rent_vat_included,
  management_fee: SAMPLE_DIAGNOSIS_DETAIL.costs.management_fee,
  labor_cost: SAMPLE_DIAGNOSIS_DETAIL.costs.labor_cost,
  other_fixed_cost: SAMPLE_DIAGNOSIS_DETAIL.costs.other_fixed_cost,
  variable_cost_rate: SAMPLE_DIAGNOSIS_DETAIL.costs.variable_cost_rate,
  expected_monthly_sales: SAMPLE_DIAGNOSIS_DETAIL.costs.expected_monthly_sales,
};

// A13: 로그인 필요. 보낸 비용만 덮어쓰고 lib/profit.ts 로 계산한다(서버와 같은 산식). 예상 손실은 계산하지 않는다
defineMock("POST", "/api/v1/diagnoses/{id}/simulations", ({ authenticated, body }): SimulationResponse => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  const request = (body ?? {}) as SimulationCreateRequest;
  if (!request.overrides && !request.exit) throw new ApiError("validation", 422, "validation_error");
  const overrides = request.overrides ?? {};
  const result = calculateProfit({
    monthly_rent: overrides.monthly_rent ?? SAMPLE_PROFIT_INPUT.monthly_rent,
    rent_vat_included: overrides.rent_vat_included ?? SAMPLE_PROFIT_INPUT.rent_vat_included,
    management_fee: overrides.management_fee ?? SAMPLE_PROFIT_INPUT.management_fee,
    labor_cost: overrides.labor_cost ?? SAMPLE_PROFIT_INPUT.labor_cost,
    other_fixed_cost: overrides.other_fixed_cost ?? SAMPLE_PROFIT_INPUT.other_fixed_cost,
    variable_cost_rate: overrides.variable_cost_rate ?? SAMPLE_PROFIT_INPUT.variable_cost_rate,
    expected_monthly_sales:
      overrides.expected_monthly_sales !== undefined
        ? overrides.expected_monthly_sales
        : SAMPLE_PROFIT_INPUT.expected_monthly_sales,
  });
  return {
    id: "00000000-0000-4000-8000-0000000000a1",
    source: "user",
    ...result,
    estimated_loss: null,
    assumptions: [],
  };
});

// A09: 로그인 필요. 보낸 위치·업종·비용을 그대로 담고, 생존은 예시 값, 첫 손익은 lib/profit.ts 로 계산한다
defineMock("POST", "/api/v1/diagnoses", ({ authenticated, body }): DiagnosisDetail => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  const request = body as DiagnosisCreateRequest | undefined;
  if (!request?.costs || !request.category_id) throw new ApiError("validation", 422, "validation_error");
  const { costs } = request;
  const profit = calculateProfit({
    monthly_rent: costs.monthly_rent,
    rent_vat_included: costs.rent_vat_included,
    management_fee: costs.management_fee,
    labor_cost: costs.labor_cost,
    other_fixed_cost: costs.other_fixed_cost,
    variable_cost_rate: costs.variable_cost_rate,
    expected_monthly_sales: costs.expected_monthly_sales ?? null,
  });
  return {
    ...SAMPLE_DIAGNOSIS_DETAIL,
    address: request.address,
    lat: request.lat,
    lng: request.lng,
    category_id: request.category_id,
    area_sqm: request.area_sqm ?? null,
    costs: { ...costs, expected_monthly_sales: costs.expected_monthly_sales ?? null },
    ...exampleSurvivalFor(request.area_sqm),
    simulation: { ...SAMPLE_DIAGNOSIS_DETAIL.simulation, ...profit },
  };
});
