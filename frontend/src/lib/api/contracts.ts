import { apiRequest } from "./client";
import type { components } from "./schema";

/**
 * A15 POST /api/v1/contracts (Notion API 명세서 6장). 로그인 필요. 본문은 multipart 다.
 * 타입은 docs/api/openapi.yaml 에서 생성한 것이다. 서버 구현(SCRUM-142) 전에는 503 이 온다.
 */
export type ContractAccepted = components["schemas"]["ContractAcceptedResponse"];

export const createContract = (form: FormData) =>
  apiRequest<ContractAccepted>("/api/v1/contracts", { method: "POST", body: form });

/** A16 GET /api/v1/contracts/{contract_id}. 로그인 필요. 없거나 만료·다른 사용자의 계약은 404 */
export type ContractDetail = components["schemas"]["ContractDetailResponse"];

export const getContract = (contractId: string, signal?: AbortSignal) =>
  apiRequest<ContractDetail>(`/api/v1/contracts/${encodeURIComponent(contractId)}`, { signal });

/** A17 PATCH /api/v1/contracts/{contract_id}/terms. 보낸 조건만 바꾼다 */
export const updateContractTerms = (contractId: string, body: components["schemas"]["ContractTermsUpdateRequest"]) =>
  apiRequest<ContractDetail>(`/api/v1/contracts/${encodeURIComponent(contractId)}/terms`, { method: "PATCH", body });
