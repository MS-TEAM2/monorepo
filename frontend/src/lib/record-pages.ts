/**
 * 마이페이지(S09) 기록 목록의 쪽 상태 (SCRUM-249, A10 진단 목록·A32 계약 목록).
 * 두 API 모두 최신순이고 `next_cursor` 로 다음 쪽을 받는다(마지막 쪽은 null). 전체 개수는 주지 않는다.
 *
 * - 마이페이지: 한 번에 넉넉히(MY_PAGE_FETCH_LIMIT) 받아 앞의 3개를 보여 주고, 받은 수(length)로 건수를 센다.
 *   기록은 30일만 보관하므로 거의 한 번에 다 온다. 더 있으면 `100건+` 로 보여 준다.
 * - 전체 보기: ALL_PAGE_SIZE 씩 받아 `더 불러오기` 로 이어 붙인다.
 */

import { toErrorKind, type ApiErrorKind } from "@/lib/api/errors";

/** 마이페이지에서 한 번에 받는 수. API 최대값이다 */
export const MY_PAGE_FETCH_LIMIT = 100;
/** 전체 보기에서 한 번에 받는 수 */
export const ALL_PAGE_SIZE = 20;

export type RecordPage<T> = {
  items: T[];
  /** 다음 쪽 커서. 마지막 쪽까지 받았으면 null */
  nextCursor: string | null;
  loading: boolean;
  /** 마지막 조회가 실패했으면 그 종류(ErrorNotice 에 넘긴다) */
  error: ApiErrorKind | null;
};

export type PageResponse<T> = { items: T[]; next_cursor: string | null };

export function initialRecordPage<T>(): RecordPage<T> {
  return { items: [], nextCursor: null, loading: true, error: null };
}

/** 조회를 시작한다. 받아 둔 항목은 그대로 둔다 */
export function startRecordPage<T>(state: RecordPage<T>): RecordPage<T> {
  return { ...state, loading: true, error: null };
}

/** 받은 쪽을 뒤에 이어 붙인다. 그 사이 기록이 늘어 겹친 항목은 한 번만 둔다 */
export function appendRecordPage<T extends { id: string }>(state: RecordPage<T>, page: PageResponse<T>): RecordPage<T> {
  const seen = new Set(state.items.map((item) => item.id));
  return {
    items: [...state.items, ...page.items.filter((item) => !seen.has(item.id))],
    nextCursor: page.next_cursor,
    loading: false,
    error: null,
  };
}

/** 실패해도 받아 둔 항목과 커서는 남겨 같은 쪽부터 다시 불러온다 */
export function failRecordPage<T>(state: RecordPage<T>, error: unknown): RecordPage<T> {
  return { ...state, loading: false, error: toErrorKind(error) };
}

/** 건수 표시. 다 받지 못했으면(다음 쪽이 있으면) `+` 를 붙인다. 처음 불러오는 중이면 null */
export function recordCountLabel(page: Pick<RecordPage<unknown>, "items" | "nextCursor" | "loading">): string | null {
  if (page.loading && page.items.length === 0) return null;
  return `${page.items.length}건${page.nextCursor ? "+" : ""}`;
}

/** 처음 불러오는 중인지(받아 둔 항목이 없다). 이때만 자리 표시를 그린다 */
export function isFirstLoad(page: Pick<RecordPage<unknown>, "items" | "loading">): boolean {
  return page.loading && page.items.length === 0;
}
