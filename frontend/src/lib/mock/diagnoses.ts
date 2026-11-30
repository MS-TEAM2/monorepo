import type { DiagnosisListItem, SimulationCreateRequest, SimulationResponse } from "@/lib/api/diagnoses";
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

/** 예시 진단의 비용 (기획서 7번 예시: 월세 250만, 관리비 30만, 인건비 300만, 기타 120만, 변동비율 40%, 예상 매출 1,300만) */
const SAMPLE_COSTS: ProfitInput = {
  monthly_rent: 2_500_000,
  rent_vat_included: false,
  management_fee: 300_000,
  labor_cost: 3_000_000,
  other_fixed_cost: 1_200_000,
  variable_cost_rate: 0.4,
  expected_monthly_sales: 13_000_000,
};

// A13: 로그인 필요. 보낸 비용만 덮어쓰고 lib/profit.ts 로 계산한다(서버와 같은 산식). 예상 손실은 계산하지 않는다
defineMock("POST", "/api/v1/diagnoses/{id}/simulations", ({ authenticated, body }): SimulationResponse => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  const request = (body ?? {}) as SimulationCreateRequest;
  if (!request.overrides && !request.exit) throw new ApiError("validation", 422, "validation_error");
  const overrides = request.overrides ?? {};
  const result = calculateProfit({
    monthly_rent: overrides.monthly_rent ?? SAMPLE_COSTS.monthly_rent,
    rent_vat_included: overrides.rent_vat_included ?? SAMPLE_COSTS.rent_vat_included,
    management_fee: overrides.management_fee ?? SAMPLE_COSTS.management_fee,
    labor_cost: overrides.labor_cost ?? SAMPLE_COSTS.labor_cost,
    other_fixed_cost: overrides.other_fixed_cost ?? SAMPLE_COSTS.other_fixed_cost,
    variable_cost_rate: overrides.variable_cost_rate ?? SAMPLE_COSTS.variable_cost_rate,
    expected_monthly_sales:
      overrides.expected_monthly_sales !== undefined
        ? overrides.expected_monthly_sales
        : SAMPLE_COSTS.expected_monthly_sales,
  });
  return {
    id: "00000000-0000-4000-8000-0000000000a1",
    source: "user",
    ...result,
    estimated_loss: null,
    assumptions: [],
  };
});
