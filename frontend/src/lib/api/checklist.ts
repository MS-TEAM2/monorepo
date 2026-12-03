import { apiRequest } from "./client";
import type { components } from "./schema";

/**
 * 체크리스트 기록 API (A35·A36·A37, docs/api/openapi.yaml). 로그인 필요, 사용자당 기록 1개.
 * 체크리스트는 로그인 전에도 쓰는 화면이라, 401 이어도 로그인 화면으로 보내지 않고 이 브라우저 기록으로 이어간다.
 */
export type ChecklistRecordDto = components["schemas"]["ChecklistRecord"];
export type ChecklistRecordRequest = components["schemas"]["ChecklistRecordRequest"];
export type ChecklistRecordResponse = components["schemas"]["ChecklistRecordResponse"];

export const CHECKLIST_RECORD_PATH = "/api/v1/checklist-record";

/** A35. 저장한 기록이 없으면 `record: null` */
export const getChecklistRecord = (signal?: AbortSignal) =>
  apiRequest<ChecklistRecordResponse>(CHECKLIST_RECORD_PATH, { signal, redirectOnUnauthorized: false });

/** A36. 기록을 통째로 저장한다. 다른 업종을 보내면 이전 기록을 대체한다 */
export const putChecklistRecord = (body: ChecklistRecordRequest, { keepalive }: { keepalive?: boolean } = {}) =>
  apiRequest<ChecklistRecordResponse>(CHECKLIST_RECORD_PATH, {
    method: "PUT",
    body,
    redirectOnUnauthorized: false,
    keepalive,
  });

/** A37. 기록이 없어도 204 다. 예시 응답은 204 를 null 로 흉내 낸다 */
export async function deleteChecklistRecord(): Promise<void> {
  await apiRequest<null | undefined>(CHECKLIST_RECORD_PATH, { method: "DELETE", redirectOnUnauthorized: false });
}
