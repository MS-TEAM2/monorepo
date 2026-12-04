/**
 * 마이페이지(S09) 기록 목록의 쪽 상태 (SCRUM-249, A10 진단 목록·A32 계약 목록).
 * 두 API 모두 최신순이고 `next_cursor` 로 다음 쪽을 받는다(마지막 쪽은 null).
 * 전체 개수는 응답의 `total` 이다. 쪽과 관계없이 같은 값이라 첫 쪽만 받아도 건수를 안다 (SCRUM-343).
 *
 * - 마이페이지: 보여 줄 최신 3개만 받고, 건수와 `전체 보기` 여부는 `total` 로 정한다.
 * - 전체 보기: ALL_PAGE_SIZE 씩 받아 `더 불러오기` 로 이어 붙인다.
 */

import { toErrorKind, type ApiErrorKind } from "@/lib/api/errors";
import { MY_REPORT_PREVIEW_COUNT } from "@/lib/my-report-view";

/** 마이페이지에서 한 번에 받는 수. 보여 줄 만큼만 받는다 */
export const MY_PAGE_FETCH_LIMIT = MY_REPORT_PREVIEW_COUNT;
/** 전체 보기에서 한 번에 받는 수 */
export const ALL_PAGE_SIZE = 20;

export type RecordPage<T> = {
  items: T[];
  /** 다음 쪽 커서. 마지막 쪽까지 받았으면 null */
  nextCursor: string | null;
  /** 전체 개수(응답의 `total`). 아직 한 쪽도 받지 못했으면 null */
  total: number | null;
  loading: boolean;
  /** 마지막 조회가 실패했으면 그 종류(ErrorNotice 에 넘긴다) */
  error: ApiErrorKind | null;
};

export type PageResponse<T> = { items: T[]; next_cursor: string | null; total: number };

export function initialRecordPage<T>(): RecordPage<T> {
  return { items: [], nextCursor: null, total: null, loading: true, error: null };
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
    total: page.total,
    loading: false,
    error: null,
  };
}

/** 실패해도 받아 둔 항목과 커서는 남겨 같은 쪽부터 다시 불러온다 */
export function failRecordPage<T>(state: RecordPage<T>, error: unknown): RecordPage<T> {
  return { ...state, loading: false, error: toErrorKind(error) };
}

/**
 * 지운 항목을 빼고 전체 개수를 그만큼 줄인다 (SCRUM-344). 커서는 그대로 둬 받아 둔 쪽 다음부터 이어 받는다
 * (A10·A32 커서는 마지막 항목 기준이라 앞 항목이 빠져도 같은 자리를 가리킨다)
 */
export function removeRecords<T extends { id: string }>(state: RecordPage<T>, ids: readonly string[]): RecordPage<T> {
  const removing = new Set(ids);
  const items = state.items.filter((item) => !removing.has(item.id));
  const removed = state.items.length - items.length;
  return { ...state, items, total: state.total === null ? null : Math.max(0, state.total - removed) };
}

/** 건수 표시. 받은 수가 아니라 전체 개수(`total`)다. 아직 받지 못했으면(처음 불러오는 중·첫 쪽 실패) null */
export function recordCountLabel(page: Pick<RecordPage<unknown>, "total">): string | null {
  return page.total === null ? null : `${page.total}건`;
}

/** 보여 준 것 말고 더 있는지. 마이페이지의 `전체 보기` 를 띄운다 */
export function hasMoreThan(page: Pick<RecordPage<unknown>, "total">, shown: number): boolean {
  return page.total !== null && page.total > shown;
}

/** 처음 불러오는 중인지(받아 둔 항목이 없다). 이때만 자리 표시를 그린다 */
export function isFirstLoad(page: Pick<RecordPage<unknown>, "items" | "loading">): boolean {
  return page.loading && page.items.length === 0;
}
