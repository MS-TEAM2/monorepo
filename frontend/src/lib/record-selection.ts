/**
 * 전체 보기의 기록 선택 삭제 (SCRUM-344, A39 진단·A40 계약 선택 삭제).
 * 한 번에 지울 수 있는 수(BULK_DELETE_MAX)까지만 고르게 하고, 응답의 세 묶음을 모두 목록에서 뺀다.
 */

import type { BulkDeleteResponse } from "@/lib/api/diagnoses";
import type { PageResponse } from "@/lib/record-pages";
import { ApiError, toErrorKind, type ApiErrorKind } from "@/lib/api/errors";

/** A39·A40 이 한 번에 받는 최대 수. 더 고르지 못하게 막는다 */
export const BULK_DELETE_MAX = 50;

export type Selection = ReadonlySet<string>;

/** 고르거나 푼다. 이미 최대만큼 골랐으면 더 고르지 않는다 */
export function toggleSelection(selection: Selection, id: string): Selection {
  const next = new Set(selection);
  if (next.has(id)) next.delete(id);
  else if (next.size < BULK_DELETE_MAX) next.add(id);
  else return selection;
  return next;
}

/** 최대만큼 골랐는지. 고르지 않은 항목의 체크박스를 잠근다 */
export const isSelectionFull = (selection: Selection): boolean => selection.size >= BULK_DELETE_MAX;

/** 목록에서 뺄 항목. 바로 지운 것, 이어서 지울 것(이미 조회 안 됨), 이미 없던 것 모두 다시 볼 수 없다 */
export function removedIds(response: BulkDeleteResponse): string[] {
  return [...response.deleted_ids, ...response.deleting_ids, ...response.not_found_ids];
}

export type RecordNoun = "진단" | "계약서";

/** 삭제를 마친 뒤 알림. 일부가 이미 지워졌거나 정리 중이어도 오류가 아니라 안내로 보여 준다 */
export function bulkDeleteNotice(
  response: BulkDeleteResponse,
  noun: RecordNoun,
): { kind: "success" | "info"; title: string; description?: string } {
  const removed = response.deleted_ids.length + response.deleting_ids.length;
  const gone = response.not_found_ids.length;
  const goneNote = gone > 0 ? `${gone}개는 이미 지워졌거나 보관 기간이 지나 목록에서 뺐어요.` : undefined;
  if (removed === 0) return { kind: "info", title: "이미 지워진 기록이에요", description: goneNote };
  const notes = [response.deleting_ids.length > 0 ? "남은 정리는 곧 끝나요." : undefined, goneNote].filter(Boolean);
  return {
    kind: "success",
    title: `${noun} ${removed}개를 삭제했어요`,
    description: notes.length > 0 ? notes.join(" ") : undefined,
  };
}

/**
 * 선택 삭제 실패를 오류 안내 종류로 바꾼다. 고른 항목은 그대로 둬 다시 시도할 수 있다.
 * 403 은 약관 동의 전이라 API 클라이언트가 동의 창을 띄운다. 공통 분류는 403 을 not_found 로 묶어
 * "자료를 찾을 수 없어요"가 되므로 단건 삭제(lib/contract-delete)처럼 다시 시도로 둔다. 401 은 로그인 안내다
 */
export function bulkDeleteFailure(error: unknown): ApiErrorKind {
  if (error instanceof ApiError && error.status === 403) return "server";
  return toErrorKind(error);
}

/** 확인 창의 설명. 모두 되돌릴 수 없고, 서로 연결된 진단·계약은 지우지 않는다 (A12·A19) */
export const BULK_DELETE_CONFIRM: Record<RecordNoun, string> = {
  진단: "되돌릴 수 없어요. 진단과 손익 계산 기록이 지워지고, 연결한 계약서는 연결만 풀려요.",
  계약서: "되돌릴 수 없어요. 분석 중인 계약서는 분석을 취소하고, 연결한 진단은 그대로 남아요.",
};

/** 전체 삭제에서 ID 를 모을 때 한 번에 받는 수. A10·A32 의 최대값이다 */
export const DELETE_ALL_LIST_LIMIT = 100;

/** ID 를 A39·A40 이 한 번에 받는 수(BULK_DELETE_MAX)씩 나눈다 */
export function chunkIds(ids: readonly string[], size: number = BULK_DELETE_MAX): string[][] {
  const chunks: string[][] = [];
  for (let start = 0; start < ids.length; start += size) chunks.push(ids.slice(start, start + size));
  return chunks;
}

export type DeleteAllResult = {
  /** 목록에서 뺄(다시 볼 수 없는) ID. 실패해도 그 전까지 지운 것은 들어 있다 */
  removed: string[];
  /** 중간에 실패했으면 그 오류. 남은 기록은 그대로다 */
  error: unknown;
};

/**
 * 전체 삭제. 진단·계약만 지우는 API 가 없어 목록(A10·A32)으로 모든 ID 를 모은 뒤 선택 삭제(A39·A40)를 50개씩 차례로 부른다.
 * 하나라도 실패하면 멈추고 그때까지 지운 ID 와 오류를 돌려준다. 다시 시도하면 남은 기록만 다시 모아 지운다
 */
export async function deleteAllRecords(
  list: (options: { limit?: number; cursor?: string }) => Promise<PageResponse<{ id: string }>>,
  bulkDelete: (ids: string[]) => Promise<BulkDeleteResponse>,
): Promise<DeleteAllResult> {
  const removed: string[] = [];
  try {
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ limit: DELETE_ALL_LIST_LIMIT, cursor });
      ids.push(...page.items.map((item) => item.id));
      cursor = page.next_cursor ?? undefined;
    } while (cursor);
    for (const chunk of chunkIds([...new Set(ids)])) {
      removed.push(...removedIds(await bulkDelete(chunk)));
    }
    return { removed, error: null };
  } catch (error) {
    return { removed, error };
  }
}

/** 전체 삭제를 마친 뒤 알림 */
export function deleteAllNotice(
  result: DeleteAllResult,
  noun: RecordNoun,
): { kind: "success" | "error"; title: string; description?: string } {
  const count = result.removed.length;
  if (result.error === null) return { kind: "success", title: `${noun} ${count}개를 모두 삭제했어요` };
  if (count === 0) return { kind: "error", title: "삭제하지 못했어요", description: "기록은 그대로예요." };
  return {
    kind: "error",
    title: `${noun} ${count}개만 삭제했어요`,
    description: "나머지는 그대로예요. 다시 시도해 주세요.",
  };
}
