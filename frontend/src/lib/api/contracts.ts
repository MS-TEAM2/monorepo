import { apiRequest, peekApiCache, UPLOAD_TIMEOUT_MS } from "./client";
import type { BulkDeleteResponse } from "./diagnoses";
import type { components } from "./schema";
import { deletionOutcome, type DeletionOutcome, type DeletionResponse } from "./users";

/**
 * A15 POST /api/v1/contracts (Notion API 명세서 6장). 로그인 필요. 본문은 multipart 다.
 * 타입은 docs/api/openapi.yaml 에서 생성한 것이다. 서버 구현(SCRUM-142) 전에는 503 이 온다.
 */
export type ContractAccepted = components["schemas"]["ContractAcceptedResponse"];

export const createContract = (form: FormData) =>
  apiRequest<ContractAccepted>("/api/v1/contracts", { method: "POST", body: form, timeoutMs: UPLOAD_TIMEOUT_MS });

/**
 * A32 GET /api/v1/contracts. 로그인 필요. 진단 연결과 관계없이 내 계약을 최근순으로 준다(취소 중·만료 제외).
 */
export type ContractList = components["schemas"]["ContractListResponse"];
export type ContractListItem = components["schemas"]["ContractListItem"];

/** 목록 응답을 잠깐 다시 쓴다. 다시 열 때 스켈레톤 없이 바로 보이고 기록이 바뀌면(올리기·삭제) 비워진다 (SCRUM-380) */
const LIST_CACHE_MS = 30_000;

export const listContracts = (options: { limit?: number; cursor?: string } = {}, signal?: AbortSignal) =>
  apiRequest<ContractList>("/api/v1/contracts", {
    query: { limit: options.limit, cursor: options.cursor },
    signal,
    cacheMs: LIST_CACHE_MS,
  });

/** 이미 받아 둔 첫 쪽(오래됐어도). 없으면 undefined */
export const peekContracts = (limit: number) => peekApiCache<ContractList>("/api/v1/contracts", { limit });

/**
 * A40 POST /api/v1/contracts/bulk-delete. 로그인 필요. 한 번에 1–50개, 삭제 방식은 A19 와 같다(처리 중이면 취소).
 * 연결된 진단은 지우지 않는다. 응답 타입은 A39 와 같다
 */
export const bulkDeleteContracts = (ids: string[]) =>
  apiRequest<BulkDeleteResponse>("/api/v1/contracts/bulk-delete", { method: "POST", body: { ids } });

/** A16 GET /api/v1/contracts/{contract_id}. 로그인 필요. 없거나 만료·다른 사용자의 계약은 404 */
export type ContractDetail = components["schemas"]["ContractDetailResponse"];

export const getContract = (contractId: string, signal?: AbortSignal) =>
  apiRequest<ContractDetail>(`/api/v1/contracts/${encodeURIComponent(contractId)}`, { signal });

/** A17 PATCH /api/v1/contracts/{contract_id}/terms. 보낸 조건만 바꾼다 */
export const updateContractTerms = (contractId: string, body: components["schemas"]["ContractTermsUpdateRequest"]) =>
  apiRequest<ContractDetail>(`/api/v1/contracts/${encodeURIComponent(contractId)}/terms`, { method: "PATCH", body });

/**
 * A47 POST /api/v1/contracts/{contract_id}/clauses. 계약서에 있는데 목록에 없는 조항을 직접 더한다 (SCRUM-381).
 * 응답은 A16 과 같다. 409 는 contract_processing · contract_failed · judgments_unavailable · clause_limit 이다.
 */
export type ContractClauseCreateRequest = components["schemas"]["ContractClauseCreateRequest"];

export const addContractClause = (contractId: string, body: ContractClauseCreateRequest) =>
  apiRequest<ContractDetail>(`/api/v1/contracts/${encodeURIComponent(contractId)}/clauses`, {
    method: "POST",
    body,
  });

/** A48 DELETE /api/v1/contracts/{contract_id}/clauses/{clause_id}. 직접 더한 조항만 지운다. 응답은 A16 과 같다 */
export const deleteContractClause = (contractId: string, clauseId: string) =>
  apiRequest<ContractDetail>(
    `/api/v1/contracts/${encodeURIComponent(contractId)}/clauses/${encodeURIComponent(clauseId)}`,
    { method: "DELETE" },
  );

/**
 * A18 POST /api/v1/contracts/{contract_id}/apply. 확인한 조건을 연결된 진단에 반영한다.
 * 부를 때마다 계산이 새로 생기고 A16 `application` 에는 가장 최근 것만 온다.
 * 409 는 contract_not_confirmed · contract_failed · contract_not_linked 다.
 */
export type ContractApplyRequest = components["schemas"]["ContractApplyRequest"];
export type ContractApplication = components["schemas"]["ContractApplication"];

export const applyContract = (contractId: string, body: ContractApplyRequest) =>
  apiRequest<ContractApplication>(`/api/v1/contracts/${encodeURIComponent(contractId)}/apply`, {
    method: "POST",
    body,
  });

/**
 * A33 PATCH /api/v1/contracts/{contract_id}/diagnosis. 진단을 연결·변경하고 `diagnosis_id` 가 null 이면 해제한다.
 * 응답은 A16 과 같고 연결이 바뀌면 `application` 이 null 이다. 서버 구현(SCRUM-195) 전에는 503 이 온다.
 */
export type ContractDiagnosisLinkRequest = components["schemas"]["ContractDiagnosisLinkRequest"];

export const linkContractDiagnosis = (contractId: string, body: ContractDiagnosisLinkRequest) =>
  apiRequest<ContractDetail>(`/api/v1/contracts/${encodeURIComponent(contractId)}/diagnosis`, {
    method: "PATCH",
    body,
  });

/**
 * A19 DELETE /api/v1/contracts/{contract_id}. 204 는 바로 끝남, 202 는 남은 정리를 정리 작업이 이어서 한다.
 * 요청 뒤 조회(A16)는 404 이고, 이미 삭제 중이거나 만료·다른 사용자의 계약도 404 다. 연결된 진단은 지우지 않는다.
 */
export const deleteContract = async (contractId: string): Promise<DeletionOutcome> =>
  deletionOutcome(
    await apiRequest<DeletionResponse>(`/api/v1/contracts/${encodeURIComponent(contractId)}`, { method: "DELETE" }),
  );
