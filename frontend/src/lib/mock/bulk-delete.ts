import type { BulkDeleteResponse } from "@/lib/api/diagnoses";
import { ApiError } from "@/lib/api/errors";

/**
 * A39·A40 예시 응답 (SCRUM-344). 1–50개가 아니면 422, 중복은 한 번만 처리한다.
 * 있는 것은 바로 지우고(deleted_ids), 없거나 이미 지운 것은 not_found_ids 에 넣는다.
 * 예시에는 정리 작업이 없어 deleting_ids 는 늘 비어 있다.
 */
export function sampleBulkDelete(
  body: unknown,
  exists: (id: string) => boolean,
  remove: (id: string) => void,
): BulkDeleteResponse {
  const ids = body !== null && typeof body === "object" && "ids" in body ? body.ids : undefined;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 50 || !ids.every((id) => typeof id === "string")) {
    throw new ApiError("validation", 422, "validation_error");
  }
  const response: BulkDeleteResponse = { deleted_ids: [], deleting_ids: [], not_found_ids: [] };
  for (const id of new Set<string>(ids)) {
    if (exists(id)) {
      remove(id);
      response.deleted_ids.push(id);
    } else {
      response.not_found_ids.push(id);
    }
  }
  return response;
}
