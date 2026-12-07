import type {
  BulkDeleteResponse,
  DiagnosisCreateRequest,
  DiagnosisDetail,
  DiagnosisListItem,
  SimulationCreateRequest,
  SimulationResponse,
} from "@/lib/api/diagnoses";
import { ApiError } from "@/lib/api/errors";
import { defineMock } from "@/lib/api/mock";
import { sampleBulkDelete } from "@/lib/mock/bulk-delete";
import { calculateProfit } from "@/lib/profit";
import { locateInSample } from "@/lib/sample-location";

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

/** 업종·비용이 다른 예시 진단. 계약에 연결한 진단을 바꿔 보는 데 쓴다 (SCRUM-196) */
export const SAMPLE_OTHER_DIAGNOSIS_ID = "00000000-0000-4000-8000-000000000011";

const SAMPLE_OTHER_DIAGNOSIS_LIST_ITEM: DiagnosisListItem = {
  id: SAMPLE_OTHER_DIAGNOSIS_ID,
  address: "서울 성동구 아차산로 100",
  category_id: "korean",
  dong_name: "성수2가3동",
  created_at: "2026-11-20T00:00:00Z",
  expires_at: "2026-12-20T00:00:00Z",
};

// A10: 로그인 필요. 예시 진단 2건이 있다고 보고, 이 탭에서 진단하기(A09)로 만든 진단을 최신순으로 앞에 둔다.
// 커서는 예시에서만 쓰는 건너뛸 개수다
defineMock("GET", "/api/v1/diagnoses", ({ authenticated, query }) => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  const recent: DiagnosisListItem[] = [...created.values()].reverse().map((d) => ({
    id: d.id,
    address: d.address,
    category_id: d.category_id,
    dong_name: d.dong_name,
    created_at: d.created_at,
    expires_at: d.expires_at,
  }));
  const limit = Number(query.get("limit")) || 20;
  const start = Number(query.get("cursor")) || 0;
  const all = [...recent, SAMPLE_DIAGNOSIS_LIST_ITEM, SAMPLE_OTHER_DIAGNOSIS_LIST_ITEM].filter(
    ({ id }) => !deletedDiagnoses.has(id),
  );
  const end = start + limit;
  return { items: all.slice(start, end), next_cursor: end < all.length ? String(end) : null, total: all.length };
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

const SAMPLE_OTHER_COSTS = {
  ...SAMPLE_DIAGNOSIS_DETAIL.costs,
  deposit: 50_000_000,
  monthly_rent: 3_200_000,
  management_fee: 200_000,
  labor_cost: 3_500_000,
  expected_monthly_sales: 15_000_000,
};

const SAMPLE_OTHER_DIAGNOSIS_DETAIL: DiagnosisDetail = {
  ...SAMPLE_DIAGNOSIS_DETAIL,
  ...SAMPLE_OTHER_DIAGNOSIS_LIST_ITEM,
  lat: 37.5446,
  lng: 127.0559,
  dong_code: "11200690",
  // 목록 타입은 null 을 허용해 상세에는 다시 적는다
  dong_name: "성수2가3동",
  gu_name: "성동구",
  costs: SAMPLE_OTHER_COSTS,
  simulation: { ...SAMPLE_DIAGNOSIS_DETAIL.simulation, ...calculateProfit(SAMPLE_OTHER_COSTS) },
};

/**
 * A09 로 만든 예시 진단. A11·A13 이 같은 진단을 쓰도록 메모리에만 둔다 (SCRUM-223).
 * 새로고침하면 사라져 404 가 된다.
 */
const created = new Map<string, DiagnosisDetail>();

/** A39 로 지운 예시 진단. 목록(A10)과 조회(A11)에서 빠진다. 새로고침하면 사라진다 (SCRUM-344) */
const deletedDiagnoses = new Set<string>();

/** A39 로 지운 예시 진단인지. 서버(A12)처럼 그 진단에 연결된 예시 계약은 연결이 풀린 것으로 보여 준다 */
export const isDeletedSampleDiagnosis = (id: string): boolean => deletedDiagnoses.has(id);

/** 테스트에서 지운 예시 진단을 되살린다 */
export function resetDeletedSampleDiagnoses(): void {
  deletedDiagnoses.clear();
}

/** 예시 진단 상세. 예시 ID 둘과 A09 로 만든 진단만 있다 */
export function findSampleDiagnosis(id: string): DiagnosisDetail | undefined {
  if (id === SAMPLE_DIAGNOSIS_ID) return SAMPLE_DIAGNOSIS_DETAIL;
  if (id === SAMPLE_OTHER_DIAGNOSIS_ID) return SAMPLE_OTHER_DIAGNOSIS_DETAIL;
  return created.get(id);
}

/** 로그인한 사용자의 예시 진단. 없으면 404 */
function findDiagnosis(authenticated: boolean, path: string): DiagnosisDetail {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  // /api/v1/diagnoses/{id}[/simulations]
  const id = path.split("/")[4] ?? "";
  const found = deletedDiagnoses.has(id) ? undefined : findSampleDiagnosis(id);
  if (!found) throw new ApiError("not_found", 404, "not_found");
  return found;
}

// A39: 고른 예시 진단을 바로 지운다. 없거나 이미 지운 것은 not_found_ids 다. 1–50개가 아니면 422
defineMock("POST", "/api/v1/diagnoses/bulk-delete", ({ authenticated, body }): BulkDeleteResponse => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  return sampleBulkDelete(
    body,
    (id) => !deletedDiagnoses.has(id) && findSampleDiagnosis(id) !== undefined,
    (id) => deletedDiagnoses.add(id),
  );
});

// A12: 바로 끝난 것(204)으로 답한다. 204 는 본문이 없어 null 로 흉내 낸다. 이후 조회·목록에서 빠진다
defineMock("DELETE", "/api/v1/diagnoses/{id}", ({ authenticated, path }) => {
  const { id } = findDiagnosis(authenticated, path);
  deletedDiagnoses.add(id);
  return null;
});

// A11
defineMock("GET", "/api/v1/diagnoses/{id}", ({ authenticated, path }) => findDiagnosis(authenticated, path));

// A13: 로그인 필요. 그 진단의 비용에 보낸 값만 덮어쓰고 lib/profit.ts 로 계산한다(서버와 같은 산식). 예상 손실은 계산하지 않는다
defineMock("POST", "/api/v1/diagnoses/{id}/simulations", ({ authenticated, path, body }): SimulationResponse => {
  const { costs } = findDiagnosis(authenticated, path);
  const request = (body ?? {}) as SimulationCreateRequest;
  if (!request.overrides && !request.exit) throw new ApiError("validation", 422, "validation_error");
  const overrides = request.overrides ?? {};
  const result = calculateProfit({
    monthly_rent: overrides.monthly_rent ?? costs.monthly_rent,
    rent_vat_included: overrides.rent_vat_included ?? costs.rent_vat_included,
    management_fee: overrides.management_fee ?? costs.management_fee,
    labor_cost: overrides.labor_cost ?? costs.labor_cost,
    other_fixed_cost: overrides.other_fixed_cost ?? costs.other_fixed_cost,
    variable_cost_rate: overrides.variable_cost_rate ?? costs.variable_cost_rate,
    expected_monthly_sales:
      overrides.expected_monthly_sales !== undefined ? overrides.expected_monthly_sales : costs.expected_monthly_sales,
  });
  return {
    id: "00000000-0000-4000-8000-0000000000a1",
    source: "user",
    ...result,
    estimated_loss: null,
    assumptions: [],
  };
});

/** 새 예시 진단 ID. crypto.randomUUID 는 http 로 연 개발 서버(휴대폰 확인)에서 없어 쓰지 않는다 */
function newDiagnosisId(): string {
  const tail = Math.floor(Math.random() * 16 ** 12)
    .toString(16)
    .padStart(12, "0");
  return `00000000-0000-4000-8000-${tail}`;
}

/** 좌표에서 가까운 예시 동. 예시 지도 밖이면 예시 진단의 동을 그대로 둔다 */
function sampleRegionFor(position: { lat: number; lng: number }) {
  const found = locateInSample(position)?.neighborhood;
  return found ? { dong_code: found.dongCode, dong_name: found.shortName, gu_name: found.gu } : {};
}

// A09: 로그인 필요. 보낸 위치·업종·비용을 새 진단으로 담고, 생존은 예시 값, 첫 손익은 lib/profit.ts 로 계산한다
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
  const detail: DiagnosisDetail = {
    ...SAMPLE_DIAGNOSIS_DETAIL,
    id: newDiagnosisId(),
    ...sampleRegionFor(request),
    address: request.address,
    lat: request.lat,
    lng: request.lng,
    category_id: request.category_id,
    area_sqm: request.area_sqm ?? null,
    costs: { ...costs, expected_monthly_sales: costs.expected_monthly_sales ?? null },
    ...exampleSurvivalFor(request.area_sqm),
    simulation: { ...SAMPLE_DIAGNOSIS_DETAIL.simulation, ...profit },
  };
  created.set(detail.id, detail);
  return detail;
});
