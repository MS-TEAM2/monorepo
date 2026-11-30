import type { ContractDetail } from "@/lib/api/contracts";
import { ApiError } from "@/lib/api/errors";
import { defineMock } from "@/lib/api/mock";
import type { components } from "@/lib/api/schema";
import { SAMPLE_DIAGNOSIS_ID } from "@/lib/mock/diagnoses";
import { createContractFields } from "@/lib/mock/startup/data";

// A15: 로그인 필요. 서버 분석(SCRUM-142)이 준비되기 전이라 실제 서버와 같이 503 으로 답한다.
// 화면은 파일이 분석되지 않았음을 알리고, 사용자가 고르면 예시 결과를 보여 준다.
defineMock("POST", "/api/v1/contracts", ({ authenticated }) => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  throw new ApiError("server", 503, "service_unavailable");
});

export const SAMPLE_CONTRACT_ID = "00000000-0000-4000-8000-000000000004";

type ContractTerm = components["schemas"]["ContractTerm"];

/** 예시 계약서의 추출값(API 단위). 신뢰도가 낮은 관리비·원상복구는 서버처럼 null 이다 */
const SAMPLE_VALUES: readonly (readonly [ContractTerm["term_key"], string, ContractTerm["extracted_value"]])[] = [
  ["deposit", "deposit", 50_000_000],
  ["monthly_rent", "rent", 3_000_000],
  ["management_fee", "mgmt", null],
  ["rent_vat_included", "vat", false],
  ["start_date", "start", "2027-01-01"],
  ["end_date", "end", "2028-12-31"],
  ["annual_increase_rate", "raise", 0.07],
  [
    "early_termination",
    "penalty",
    { allowed: true, penalty_amount: null, notice_months: null, penalty_covers_remaining_rent: true },
  ],
  ["restoration", "restore", null],
];

/** A16 예시 응답. 근거 문장과 신뢰도는 예시 계약서 칸과 같다 */
export function sampleContractDetail(): ContractDetail {
  const fields = createContractFields();
  return {
    id: SAMPLE_CONTRACT_ID,
    diagnosis_id: SAMPLE_DIAGNOSIS_ID,
    status: "needs_review",
    step: null,
    original_deleted: true,
    terms: SAMPLE_VALUES.map(([term_key, fieldKey, extracted_value]) => {
      const field = fields.find((item) => item.key === fieldKey);
      return {
        term_key,
        extracted_value,
        confirmed_value: null,
        evidence_text: field?.src ?? null,
        page_no: 1,
        confidence: field?.conf ?? null,
      };
    }),
    findings: [],
    application: null,
    error_code: null,
    created_at: "2026-11-30T00:00:00Z",
    expires_at: "2026-12-30T00:00:00Z",
    notice: "법률 자문이 아닌 검토 보조입니다",
  };
}

function requireContract(authenticated: boolean, path: string): void {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  if (!path.split("/").includes(SAMPLE_CONTRACT_ID)) throw new ApiError("not_found", 404, "not_found");
}

// A16: 예시 계약 ID 만 있고 나머지는 404
defineMock("GET", "/api/v1/contracts/{id}", ({ authenticated, path }) => {
  requireContract(authenticated, path);
  return sampleContractDetail();
});

// A17: 확인값을 저장하지 않고 보낸 값을 반영한 응답만 만든다. 필수 조건 검사는 서버와 같다
defineMock("PATCH", "/api/v1/contracts/{id}/terms", ({ authenticated, path, body }) => {
  requireContract(authenticated, path);
  const { terms, complete } = body as components["schemas"]["ContractTermsUpdateRequest"];
  const values = new Map(terms.map((term) => [term.term_key, term.confirmed_value]));
  const required = ["monthly_rent", "start_date", "end_date"] as const;
  if (complete && required.some((key) => (values.get(key) ?? null) === null)) {
    throw new ApiError("validation", 422, "terms_incomplete");
  }
  const detail = sampleContractDetail();
  return {
    ...detail,
    status: complete ? "confirmed" : "needs_review",
    terms: detail.terms.map((term) => ({ ...term, confirmed_value: values.get(term.term_key) ?? null })),
  } satisfies ContractDetail;
});
