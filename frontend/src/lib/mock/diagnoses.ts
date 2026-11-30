import type {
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

/** 예시 진단 상세. 생존확률은 만들지 않고 자료 없음으로 둔다 */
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
  survival: {
    available: false,
    model_version: null,
    points: [],
    interval_level: null,
    sample_size: null,
    reason: "예시 응답",
  },
  factors: [],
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
