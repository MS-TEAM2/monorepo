import type {
  ContractApplication,
  ContractApplyRequest,
  ContractDetail,
  ContractList,
  ContractListItem,
} from "@/lib/api/contracts";
import { ApiError } from "@/lib/api/errors";
import { defineMock, isDiagnosisMockMode } from "@/lib/api/mock";
import type { components } from "@/lib/api/schema";
import type { BulkDeleteResponse } from "@/lib/api/diagnoses";
import { planApplication, type ConfirmedValue } from "@/lib/mock/contract-apply";
import { sampleBulkDelete } from "@/lib/mock/bulk-delete";
import { resetSampleProgress, SAMPLE_PROGRESS_IDS, sampleProgressDetail } from "@/lib/mock/contract-progress";
import {
  findSampleDiagnosis,
  isDeletedSampleDiagnosis,
  SAMPLE_DIAGNOSIS_DETAIL,
  SAMPLE_DIAGNOSIS_ID,
} from "@/lib/mock/diagnoses";
import { createContractFields } from "@/lib/mock/startup/data";

// A15: 로그인 필요. 서버 분석(SCRUM-142)이 준비되기 전이라 실제 서버와 같이 503 으로 답한다.
// 화면은 파일이 분석되지 않았음을 알리고, 사용자가 고르면 예시 결과를 보여 준다.
defineMock("POST", "/api/v1/contracts", ({ authenticated }) => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  throw new ApiError("server", 503, "service_unavailable");
});

export const SAMPLE_CONTRACT_ID = "00000000-0000-4000-8000-000000000004";
/** 진단에 연결하지 않은 예시 계약. S08 에서 비교를 숨기는 화면을 확인한다 */
export const SAMPLE_UNLINKED_CONTRACT_ID = "00000000-0000-4000-8000-000000000005";

/** 예시 기록 목록(A32)의 계약. 최근순이고, 열면 A16 예시가 같은 상태와 날짜를 돌려준다 (SCRUM-197) */
const SAMPLE_RECORDS = [
  { id: SAMPLE_PROGRESS_IDS.stuck, created_at: "2026-11-30T09:00:00Z", expires_at: "2026-12-30T09:00:00Z" },
  { id: SAMPLE_CONTRACT_ID, created_at: "2026-11-30T00:00:00Z", expires_at: "2026-12-30T00:00:00Z" },
  { id: SAMPLE_UNLINKED_CONTRACT_ID, created_at: "2026-11-29T00:00:00Z", expires_at: "2026-12-29T00:00:00Z" },
  { id: SAMPLE_PROGRESS_IDS.alreadyFailed, created_at: "2026-11-28T00:00:00Z", expires_at: "2026-12-28T00:00:00Z" },
] as const;

/** 목록(A32)에 처음부터 들어 있는 예시 계약. 화면은 이 기록에만 `예시 데이터` 를 붙인다 (SCRUM-353) */
export const SAMPLE_CONTRACT_LIST_IDS: readonly string[] = SAMPLE_RECORDS.map(({ id }) => id);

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

type ContractFinding = components["schemas"]["ContractFinding"];
type AdditionalCheck = components["schemas"]["ContractAdditionalCheck"];

type SampleFinding = Pick<
  ContractFinding,
  "rule_id" | "severity" | "evidence_text" | "reason" | "check_points" | "question" | "confidence"
>;

/**
 * 예시 계약서의 위험 특약. 이유·확인할 내용·질문은 서버의 고정 문구(ai_core/contract/risk.py)와 같다.
 * 서버처럼 쪽 → 규칙 순서이고, 법령(`law`)과 수정 제안(`suggestion`)은 확인 전이라 비운다.
 */
const SAMPLE_FINDINGS: readonly SampleFinding[] = [
  {
    rule_id: "R01",
    severity: "high",
    evidence_text: "임차인 사정으로 해지 시 잔여 기간 차임 전액을 위약금으로 지급한다",
    reason: "중간에 계약을 끝내기 어렵거나, 끝낼 때 내야 할 돈이 클 수 있습니다.",
    check_points: ["중도해지를 할 수 있는지와 그 조건", "위약금 금액·계산 방법과 남은 월세 부담 여부"],
    question: "계약 기간 중에 해지할 수 있나요? 그때 내야 하는 돈은 어떻게 계산하나요?",
    confidence: 0.9,
  },
  {
    rule_id: "R02",
    severity: "high",
    evidence_text: "임차인은 퇴거 시 공실 상태로 원상복구한다",
    reason: "퇴거할 때 원상복구 범위가 예상보다 넓어져 비용이 늘 수 있습니다.",
    check_points: [
      "원상복구의 기준 시점(입점 당시 상태인지)",
      "이전 임차인의 시설과 통상 마모의 포함 여부, 입점 시 현황 기록",
    ],
    question: "원상복구는 어느 시점 상태를 기준으로 하고, 입점 전부터 있던 시설도 포함되나요?",
    confidence: 0.86,
  },
  {
    rule_id: "R03",
    severity: "high",
    evidence_text: "임차인은 매년 차임을 7% 인상하는 데 동의한다",
    reason: "월세가 예상보다 많이 또는 자주 오를 수 있어 확인이 필요합니다.",
    check_points: ["인상률이나 상한", "인상 시점·횟수와 누가 어떻게 정하는지"],
    question: "월세는 언제, 몇 번, 최대 얼마까지 오를 수 있고 어떻게 정하나요?",
    confidence: 0.92,
  },
  {
    rule_id: "R04",
    severity: "medium",
    evidence_text: "관리비는 월 금 3?만원으로 하되 임대인이 필요 시 조정할 수 있다",
    reason: "관리비로 내는 돈이 예상과 다르거나 늘 수 있습니다.",
    check_points: ["관리비 금액·계산 방법과 포함 항목", "관리비 조정 방법과 내역 제공 여부"],
    question: "관리비 내역을 항목별로 받을 수 있나요? 금액은 어떻게 정하고 바뀌나요?",
    confidence: 0.81,
  },
];

function sampleFindings(): ContractFinding[] {
  return SAMPLE_FINDINGS.map((finding, index) => ({
    ...finding,
    id: `00000000-0000-4000-8000-0000000000f${index + 1}`,
    check_points: [...finding.check_points],
    page_no: 1,
    suggestion: null,
    law: null,
  }));
}

/**
 * A16 `law_check` 예시 (SCRUM-267). 원문은 예시 문장이다. 조문 값은
 * `ai/src/ai_core/contract/legal_articles.csv` 에서 원문 대조를 마친 행을 옮겼다.
 * 이유·확인할 내용·질문은 서버 고정 문구(`ai_core.contract.law_review`)와 같다.
 */
const SAMPLE_REASON = "검색한 법령과 함께 계약 전에 확인해 볼 조항입니다.";
const SAMPLE_CHECK_POINTS = ["이 조항이 실제로 뜻하는 범위와 조건", "함께 표시한 법령이 이 계약에 적용되는지"];
const SAMPLE_QUESTION = "이 조항은 어떤 경우에 적용되고, 임차인이 지게 되는 부담은 무엇인가요?";
const SANGIM = {
  law_name: "상가건물 임대차보호법",
  effective_on: "2026-05-12",
  source_url: "https://www.law.go.kr/법령/상가건물임대차보호법",
};
const CIVIL = { law_name: "민법", effective_on: "2026-03-17", source_url: "https://www.law.go.kr/법령/민법" };

function sampleLawCheck(): NonNullable<ContractDetail["law_check"]> {
  const item = (
    index: number,
    page_no: number,
    evidence_text: string,
    laws: AdditionalCheck["laws"],
  ): AdditionalCheck => ({
    id: `00000000-0000-4000-8000-0000000000a${index}`,
    page_no,
    evidence_text,
    reason: SAMPLE_REASON,
    check_points: [...SAMPLE_CHECK_POINTS],
    question: SAMPLE_QUESTION,
    laws,
  });
  return {
    status: "ok",
    items: [
      item(1, 1, "임차인은 임대인의 서면 동의 없이 임차권을 양도하거나 점포를 전대할 수 없다.", [
        { ...CIVIL, article_no: "629", title: "임차권의 양도, 전대의 제한" },
        { ...SANGIM, article_no: "13", title: "전대차관계에 대한 적용 등" },
      ]),
      item(2, 2, "임차인이 차임을 2회 이상 연체하면 임대인은 최고 없이 계약을 해지할 수 있다.", [
        { ...SANGIM, article_no: "10의8", title: "차임연체와 해지" },
      ]),
    ],
  };
}

/** A16 `judgments` 예시. 주의 하나, 확인 필요 하나, 괜찮음 둘 (SCRUM-268) */
function sampleJudgments(): NonNullable<ContractDetail["judgments"]> {
  const [first] = sampleFindings();
  const empty = {
    phrase: null,
    rule_id: null,
    severity: null,
    reason: "",
    check_points: [],
    question: "",
    laws: [],
    source: "ocr" as const,
  };
  return {
    status: "ok",
    items: [
      {
        id: "00000000-0000-4000-8000-0000000000b1",
        page_no: first?.page_no ?? 1,
        evidence_text: first?.evidence_text ?? "임차인은 계약 종료 시 권리금을 주장하지 않는다.",
        source: "ocr" as const,
        verdict: "caution",
        phrase: "권리금을 주장하지 않는다",
        rule_id: "R05",
        severity: "high",
        reason: "나갈 때 권리금을 회수하기 어려울 수 있습니다.",
        check_points: ["권리금 포기·주선 금지 문구가 있는지", "신규 임차인 주선 절차와 거절할 수 있는 사유"],
        question: "계약이 끝날 때 신규 임차인을 주선해 권리금을 받을 수 있나요?",
        laws: [
          {
            ...SANGIM,
            article_no: "10의4",
            title: "권리금 회수기회 보호 등",
            plain:
              "임차인이 새 임차인을 데려오면 임대인은 정당한 사유 없이 거절하거나 권리금 받는 것을 방해할 수 없어요",
          },
        ],
      },
      {
        id: "00000000-0000-4000-8000-0000000000b2",
        page_no: 2,
        evidence_text: "임대인은 사전 통지 없이 점포의 시설 사용 방법을 바꿀 수 있다.",
        source: "ocr" as const,
        verdict: "check",
        phrase: "사전 통지 없이",
        rule_id: null,
        severity: null,
        reason: "상가건물 임대차보호법 제10조보다 임차인에게 불리할 수 있어 확인이 필요합니다.",
        check_points: ["함께 표시한 조문과 이 특약의 차이", "임차인에게 불리하게 바뀌는 부분"],
        question: "이 특약은 법에서 정한 것보다 임차인에게 불리한 부분이 있나요?",
        laws: [
          {
            ...SANGIM,
            article_no: "10",
            title: "계약갱신 요구 등",
            plain:
              "임차인이 갱신을 요구하면 임대인은 정당한 사유 없이 거절할 수 없고 첫 계약부터 10년까지 요구할 수 있어요",
          },
        ],
      },
      {
        id: "00000000-0000-4000-8000-0000000000b3",
        page_no: 1,
        evidence_text: "임대료는 계약기간 동안 처음 정한 금액으로 고정한다.",
        verdict: "ok",
        ...empty,
      },
      {
        id: "00000000-0000-4000-8000-0000000000b4",
        page_no: 2,
        evidence_text: "계약갱신요구권은 상가건물 임대차보호법에서 정한 바에 따른다.",
        verdict: "ok",
        ...empty,
      },
    ],
  };
}

/** A16 예시 응답. 근거 문장과 신뢰도는 예시 계약서 칸과 같다 */
export function sampleContractDetail(): ContractDetail {
  const fields = createContractFields();
  return {
    id: SAMPLE_CONTRACT_ID,
    diagnosis_id: SAMPLE_DIAGNOSIS_ID,
    status: "needs_review",
    source: "upload",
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
    findings: sampleFindings(),
    law_check: sampleLawCheck(),
    judgments: sampleJudgments(),
    application: null,
    error_code: null,
    created_at: "2026-11-30T00:00:00Z",
    expires_at: "2026-12-30T00:00:00Z",
    notice: "법률 자문이 아닌 검토 보조입니다",
  };
}

/**
 * A17 로 저장한 확인값과 A18 계산. 예시 흐름이 S07 → S08 로 이어지게 메모리에만 둔다.
 * 새로고침하면 사라지고, 계약 내용은 브라우저 저장소에 남기지 않는다.
 */
const saved = new Map<string, ContractDetail>();

/** A19 로 삭제한 예시 계약. 새로고침하면 사라진다 */
const deleted = new Set<string>();

/** 테스트에서 저장한 예시를 비운다 */
export function resetSampleContracts(): void {
  saved.clear();
  deleted.clear();
  resetSampleProgress();
}

/**
 * 로그인한 사용자의 예시 계약. 연결한 예시 진단을 A39 로 지웠으면 서버(A12)처럼 연결이 풀린 것으로 준다 (SCRUM-344)
 */
function findContract(authenticated: boolean, path: string): ContractDetail {
  const detail = findSampleContract(authenticated, path);
  return detail.diagnosis_id !== null && isDeletedSampleDiagnosis(detail.diagnosis_id)
    ? { ...detail, diagnosis_id: null, application: null }
    : detail;
}

/** 예시 ID 둘과 진행·실패 예시만 있고 나머지는 404 */
function findSampleContract(authenticated: boolean, path: string): ContractDetail {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  // /api/v1/contracts/{id}[/terms|/apply|/diagnosis]
  const id = path.split("/")[4] ?? "";
  if (deleted.has(id)) throw new ApiError("not_found", 404, "not_found");
  const stored = saved.get(id);
  if (stored) return stored;
  const record = SAMPLE_RECORDS.find((item) => item.id === id);
  const base = sampleContractDetail();
  const sample = record ? { ...base, created_at: record.created_at, expires_at: record.expires_at } : base;
  const progress = sampleProgressDetail(id, sample);
  if (progress) return progress;
  if (id !== SAMPLE_CONTRACT_ID && id !== SAMPLE_UNLINKED_CONTRACT_ID) {
    throw new ApiError("not_found", 404, "not_found");
  }
  return id === SAMPLE_CONTRACT_ID ? sample : { ...sample, id, diagnosis_id: null };
}

/** A32 항목의 연결한 진단. 진단이 실제 서버면 예시에서 주소·업종을 알 수 없는 ID 가 올 수 있다 */
function listDiagnosis(diagnosisId: string | null): ContractListItem["diagnosis"] {
  if (diagnosisId === null) return null;
  const found = findSampleDiagnosis(diagnosisId);
  if (found) return { id: found.id, address: found.address, category_id: found.category_id };
  return isDiagnosisMockMode()
    ? null
    : { id: diagnosisId, address: "연결한 진단 (주소는 예시에 없어요)", category_id: "" };
}

// A32: 예시 계약의 지금 상태를 최근순으로 준다. A17·A33 으로 바꾼 것도 반영한다.
// 커서는 예시에서만 쓰는 건너뛸 개수다
defineMock("GET", "/api/v1/contracts", ({ authenticated, query }): ContractList => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  const limit = Number(query.get("limit") ?? 20);
  const start = Number(query.get("cursor") ?? 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(start) || start < 0) {
    throw new ApiError("validation", 422, "validation_error");
  }
  const records = SAMPLE_RECORDS.filter(({ id }) => !deleted.has(id));
  const items = records.slice(start, start + limit).map(({ id }): ContractListItem => {
    const detail = findContract(authenticated, `/api/v1/contracts/${id}`);
    return {
      id: detail.id,
      status: detail.status,
      source: detail.source,
      diagnosis: listDiagnosis(detail.diagnosis_id),
      created_at: detail.created_at,
      expires_at: detail.expires_at,
    };
  });
  const end = start + limit;
  return { items, next_cursor: end < records.length ? String(end) : null, total: records.length };
});

// A19: 바로 끝난 것(204)으로 답한다. 204 는 본문이 없어 null 로 흉내 낸다. 이후 조회·목록에서 빠진다
defineMock("DELETE", "/api/v1/contracts/{id}", ({ authenticated, path }) => {
  const { id } = findContract(authenticated, path);
  deleted.add(id);
  saved.delete(id);
  return null;
});

// A40: 고른 예시 계약을 바로 지운다. 없거나 이미 지운 것은 not_found_ids 다 (SCRUM-344)
defineMock("POST", "/api/v1/contracts/bulk-delete", ({ authenticated, body }): BulkDeleteResponse => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  return sampleBulkDelete(
    body,
    (id) => !deleted.has(id) && SAMPLE_RECORDS.some((record) => record.id === id),
    (id) => {
      deleted.add(id);
      saved.delete(id);
    },
  );
});

// A16
defineMock("GET", "/api/v1/contracts/{id}", ({ authenticated, path }) => findContract(authenticated, path));

// A17: 보낸 조건만 바꾼다. 필수 조건 검사는 서버와 같고, 다시 저장하면 이전 반영 결과는 지워진다
defineMock("PATCH", "/api/v1/contracts/{id}/terms", ({ authenticated, path, body }) => {
  const detail = findContract(authenticated, path);
  const { terms, complete } = body as components["schemas"]["ContractTermsUpdateRequest"];
  const values = new Map<string, ConfirmedValue>(terms.map((term) => [term.term_key, term.confirmed_value]));
  const required = ["monthly_rent", "start_date", "end_date"] as const;
  if (complete && required.some((key) => (values.get(key) ?? null) === null)) {
    throw new ApiError("validation", 422, "terms_incomplete");
  }
  const updated: ContractDetail = {
    ...detail,
    status: complete ? "confirmed" : "needs_review",
    terms: detail.terms.map((term) =>
      values.has(term.term_key) ? { ...term, confirmed_value: values.get(term.term_key) ?? null } : term,
    ),
    application: null,
  };
  saved.set(updated.id, updated);
  return updated;
});

// A47·A48: 읽지 못한 특약을 직접 더하고 지운다. 서버처럼 자동 분석은 하지 않고 확인 필요로 맨 뒤에 붙인다
defineMock("POST", "/api/v1/contracts/{id}/clauses", ({ authenticated, path, body }): ContractDetail => {
  const detail = findContract(authenticated, path);
  if (detail.status === "processing") throw new ApiError("conflict", 409, "contract_processing");
  if (detail.status === "failed") throw new ApiError("conflict", 409, "contract_failed");
  if (detail.judgments === null) throw new ApiError("conflict", 409, "judgments_unavailable");
  const { text, page_no } = body as components["schemas"]["ContractClauseCreateRequest"];
  const clean = text.trim();
  if (clean === "" || clean.length > 500) throw new ApiError("validation", 422, "validation_error");
  if (detail.judgments.items.filter((item) => item.source === "user").length >= 20) {
    throw new ApiError("conflict", 409, "clause_limit");
  }
  const added = {
    id: crypto.randomUUID(),
    page_no: page_no ?? 0,
    evidence_text: clean,
    verdict: "check" as const,
    phrase: null,
    rule_id: null,
    severity: null,
    reason: "직접 추가한 특약이에요. 자동 분석을 하지 않아 위험한지는 판단하지 않았어요.",
    check_points: ["계약서 원문과 같은 내용인지", "금액·기간·조건이 분명하게 적혀 있는지"],
    question: "이 특약이 어떤 뜻이고 어떤 경우에 적용되는지 설명해 주실 수 있나요?",
    laws: [],
    source: "user" as const,
  };
  const updated: ContractDetail = {
    ...detail,
    judgments: { ...detail.judgments, items: [...detail.judgments.items, added] },
  };
  saved.set(updated.id, updated);
  return updated;
});

defineMock("DELETE", "/api/v1/contracts/{id}/clauses/{clauseId}", ({ authenticated, path }): ContractDetail => {
  const [, , , , , , clauseId = ""] = path.split("/");
  const detail = findContract(authenticated, path);
  if (detail.judgments === null) throw new ApiError("conflict", 409, "judgments_unavailable");
  const items = detail.judgments.items.filter((item) => !(item.id === clauseId && item.source === "user"));
  if (items.length === detail.judgments.items.length) throw new ApiError("not_found", 404, "not_found");
  const updated: ContractDetail = { ...detail, judgments: { ...detail.judgments, items } };
  saved.set(updated.id, updated);
  return updated;
});

// A33: 진단을 연결·변경·해제한다. 연결이 바뀌면 이전 반영 결과를 지우고, 같은 진단을 보내면 그대로 둔다.
// 진단이 실제 서버면 예시에서는 그 진단을 알 수 없어 ID 를 그대로 받는다
defineMock("PATCH", "/api/v1/contracts/{id}/diagnosis", ({ authenticated, path, body }): ContractDetail => {
  const detail = findContract(authenticated, path);
  if (detail.status === "processing") throw new ApiError("conflict", 409, "contract_processing");
  if (detail.status === "failed") throw new ApiError("conflict", 409, "contract_failed");
  const { diagnosis_id, same_place_confirmed } = body as components["schemas"]["ContractDiagnosisLinkRequest"];
  if (diagnosis_id !== null) {
    if (same_place_confirmed !== true) throw new ApiError("validation", 422, "same_place_unconfirmed");
    if (isDiagnosisMockMode() && !findSampleDiagnosis(diagnosis_id)) {
      throw new ApiError("not_found", 404, "not_found");
    }
  }
  if (diagnosis_id === detail.diagnosis_id) return detail;
  const updated: ContractDetail = { ...detail, diagnosis_id, application: null };
  saved.set(updated.id, updated);
  return updated;
});

// A18: 확인을 마치고 진단에 연결한 계약만 계산한다. 진단 비용은 연결한 예시 진단 상세(A11)의 값이고,
// 진단이 실제 서버면 그 비용을 알 수 없어 예시 진단의 값을 쓴다
defineMock("POST", "/api/v1/contracts/{id}/apply", ({ authenticated, path, body }): ContractApplication => {
  const detail = findContract(authenticated, path);
  if (detail.status !== "confirmed") throw new ApiError("conflict", 409, "contract_not_confirmed");
  if (detail.diagnosis_id === null) throw new ApiError("conflict", 409, "contract_not_linked");
  const diagnosis = isDiagnosisMockMode() ? findSampleDiagnosis(detail.diagnosis_id) : SAMPLE_DIAGNOSIS_DETAIL;
  if (!diagnosis) throw new ApiError("conflict", 409, "contract_not_linked");
  const confirmed = new Map(
    detail.terms.flatMap((term) =>
      term.confirmed_value === null ? [] : [[term.term_key, term.confirmed_value] as const],
    ),
  );
  const application: ContractApplication = {
    ...planApplication(diagnosis.costs, confirmed, (body as ContractApplyRequest).exit),
    simulation_id: "00000000-0000-4000-8000-0000000000a2",
    created_at: "2026-11-30T00:00:00Z",
  };
  saved.set(detail.id, { ...detail, application });
  return application;
});
