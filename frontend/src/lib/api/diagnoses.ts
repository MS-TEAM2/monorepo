import { apiRequest } from "./client";
import type { components } from "./schema";

/** A10 GET /api/v1/diagnoses (docs/api/openapi.yaml). 로그인 필요. 최신순, 마지막 쪽은 next_cursor 가 null */
export type DiagnosisListItem = components["schemas"]["DiagnosisListItem"];
export type DiagnosisList = components["schemas"]["DiagnosisListResponse"];

export const listDiagnoses = (options: { limit?: number; cursor?: string } = {}, signal?: AbortSignal) =>
  apiRequest<DiagnosisList>("/api/v1/diagnoses", {
    query: { limit: options.limit, cursor: options.cursor },
    signal,
  });

/** A11 GET /api/v1/diagnoses/{diagnosis_id}. 로그인 필요. 없거나 만료·다른 사용자의 진단은 404 */
export type DiagnosisDetail = components["schemas"]["DiagnosisDetailResponse"];

export const getDiagnosis = (diagnosisId: string, signal?: AbortSignal) =>
  apiRequest<DiagnosisDetail>(`/api/v1/diagnoses/${encodeURIComponent(diagnosisId)}`, { signal });

export type DiagnosisCreateRequest = components["schemas"]["DiagnosisCreateRequest"];

/** A09 POST /api/v1/diagnoses. 로그인 필요. 생존 추정과 첫 손익 계산 결과를 상세(A11)와 같은 모양으로 돌려준다 */
export const createDiagnosis = (body: DiagnosisCreateRequest) =>
  apiRequest<DiagnosisDetail>("/api/v1/diagnoses", { method: "POST", body });

export type SimulationCreateRequest = components["schemas"]["SimulationCreateRequest"];
export type SimulationResponse = components["schemas"]["SimulationResponse"];

/** A13 POST /api/v1/diagnoses/{id}/simulations. 비용을 덮어써 손익을 다시 계산한다. 생존확률은 그대로다 */
export const createSimulation = (diagnosisId: string, body: SimulationCreateRequest, signal?: AbortSignal) =>
  apiRequest<SimulationResponse>(`/api/v1/diagnoses/${encodeURIComponent(diagnosisId)}/simulations`, {
    method: "POST",
    body,
    signal,
  });
