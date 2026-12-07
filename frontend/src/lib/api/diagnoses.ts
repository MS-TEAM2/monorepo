import { apiRequest, peekApiCache } from "./client";
import type { components } from "./schema";
import { deletionOutcome, type DeletionOutcome, type DeletionResponse } from "./users";

/** A10 GET /api/v1/diagnoses (docs/api/openapi.yaml). 로그인 필요. 최신순, 마지막 쪽은 next_cursor 가 null */
export type DiagnosisListItem = components["schemas"]["DiagnosisListItem"];
export type DiagnosisList = components["schemas"]["DiagnosisListResponse"];

/** 목록 응답을 잠깐 다시 쓴다. 다시 열 때 스켈레톤 없이 바로 보이고 기록이 바뀌면(올리기·삭제) 비워진다 (SCRUM-380) */
const LIST_CACHE_MS = 30_000;

export const listDiagnoses = (options: { limit?: number; cursor?: string } = {}, signal?: AbortSignal) =>
  apiRequest<DiagnosisList>("/api/v1/diagnoses", {
    query: { limit: options.limit, cursor: options.cursor },
    signal,
    cacheMs: LIST_CACHE_MS,
  });

/** 이미 받아 둔 첫 쪽(오래됐어도). 없으면 undefined */
export const peekDiagnoses = (limit: number) => peekApiCache<DiagnosisList>("/api/v1/diagnoses", { limit });

/** A39·A40 선택 삭제의 요청·응답. 응답은 바로 지운 것·이어서 지울 것·이미 없던 것으로 나뉜다 */
export type BulkDeleteResponse = components["schemas"]["BulkDeleteResponse"];

/** A39 POST /api/v1/diagnoses/bulk-delete. 로그인 필요. 한 번에 1–50개, 삭제 방식은 A12 와 같다 */
export const bulkDeleteDiagnoses = (ids: string[]) =>
  apiRequest<BulkDeleteResponse>("/api/v1/diagnoses/bulk-delete", { method: "POST", body: { ids } });

/** A11 GET /api/v1/diagnoses/{diagnosis_id}. 로그인 필요. 없거나 만료·다른 사용자의 진단은 404 */
export type DiagnosisDetail = components["schemas"]["DiagnosisDetailResponse"];

export const getDiagnosis = (diagnosisId: string, signal?: AbortSignal) =>
  apiRequest<DiagnosisDetail>(`/api/v1/diagnoses/${encodeURIComponent(diagnosisId)}`, { signal });

/**
 * A12 DELETE /api/v1/diagnoses/{diagnosis_id}. 204 는 바로 끝남, 202 는 남은 정리를 정리 작업이 이어서 한다.
 * 이후 조회(A11)는 404 이고, 이미 삭제 중이거나 만료·다른 사용자의 진단도 404 다. 연결된 계약은 연결만 풀린다.
 */
export const deleteDiagnosis = async (diagnosisId: string): Promise<DeletionOutcome> =>
  deletionOutcome(
    await apiRequest<DeletionResponse>(`/api/v1/diagnoses/${encodeURIComponent(diagnosisId)}`, { method: "DELETE" }),
  );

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
