"use client";

import { useEffect, useRef, useState } from "react";

import {
  appendRecordPage,
  clampPage,
  needsMoreForPage,
  pageCount,
  pageItems,
  failRecordPage,
  initialRecordPage,
  removeRecords,
  startRecordPage,
  type PageResponse,
  type RecordPage,
} from "@/lib/record-pages";

type FetchPage<T> = (options: { limit?: number; cursor?: string }, signal?: AbortSignal) => Promise<PageResponse<T>>;

/**
 * 마이페이지 기록 목록(A10·A32)을 쪽 단위로 불러온다 (SCRUM-249).
 * 기록은 이 화면의 상태에만 두고 브라우저에 저장하지 않는다. 화면을 나가면 남은 조회를 멈춘다.
 * `fetchPage` 는 모듈에 있는 함수(listDiagnoses·listContracts)를 넘긴다.
 */
export function useRecordPages<T extends { id: string }>(
  fetchPage: FetchPage<T>,
  limit: number,
  /** 이미 받아 둔 첫 쪽. 있으면 스켈레톤 없이 먼저 보여 주고, 오래됐으면 조용히 다시 받아 바꾼다 (SCRUM-380) */
  peekFirstPage?: (limit: number) => PageResponse<T> | undefined,
) {
  const [page, setPage] = useState(() => {
    const cached = peekFirstPage?.(limit);
    return cached ? appendRecordPage(initialRecordPage<T>(), cached) : initialRecordPage<T>();
  });
  // attempt 는 같은 커서로 다시 부를 때도 조회가 다시 돌게 한다
  const [request, setRequest] = useState({ cursor: null as string | null, attempt: 0 });
  // 지금 목록. 삭제 응답을 기다리는 동안 다음 쪽이 들어와도 remove 가 최신 목록에서 빼게 한다
  const latest = useRef(page);
  useEffect(() => {
    latest.current = page;
  });

  useEffect(() => {
    const controller = new AbortController();
    fetchPage({ limit, cursor: request.cursor ?? undefined }, controller.signal).then(
      (response) => {
        if (controller.signal.aborted) return;
        // 첫 쪽은 받아 둔 목록을 바꾼다(그 사이 지워진 기록이 남지 않게). 다음 쪽은 뒤에 이어 붙인다
        setPage((previous) => appendRecordPage(request.cursor === null ? initialRecordPage<T>() : previous, response));
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setPage((previous) => failRecordPage(previous, error));
      },
    );
    return () => controller.abort();
  }, [fetchPage, limit, request]);

  const load = (cursor: string | null) => {
    setPage(startRecordPage);
    setRequest((previous) => ({ cursor, attempt: previous.attempt + 1 }));
  };

  return {
    ...page,
    loadMore: () => load(page.nextCursor),
    retry: () => load(request.cursor),
    /**
     * 지운 항목을 빼고 전체 개수를 줄인다 (SCRUM-344). 받아 둔 쪽과 커서는 그대로다.
     * 받아 둔 것을 모두 지웠는데 다음 쪽이 있으면 빈 안내 대신 다음 쪽을 이어 받는다
     */
    remove: (ids: readonly string[]) => {
      const next = removeRecords(latest.current, ids);
      latest.current = next;
      if (next.items.length === 0 && next.nextCursor) {
        setPage(startRecordPage(next));
        setRequest((previous) => ({ cursor: next.nextCursor, attempt: previous.attempt + 1 }));
        return;
      }
      setPage(next);
    },
    /** 처음부터 다시 받는다(내 데이터를 지운 뒤 등) */
    reload: () => {
      setPage(initialRecordPage<T>());
      setRequest((previous) => ({ cursor: null, attempt: previous.attempt + 1 }));
    },
  };
}

/**
 * 받아 둔 기록을 쪽 번호로 나눠 보여 준다. 고른 쪽이 아직 다 오지 않았으면 다음 커서를 이어 받는다.
 * 지워서 쪽 수가 줄면 마지막 쪽을 보여 준다. `records` 는 useRecordPages 의 반환값이다
 */
export function useRecordPagination<T>(records: RecordPage<T> & { loadMore: () => void }, perPage?: number) {
  const [selected, setSelected] = useState(1);
  const count = pageCount(records.total, perPage);
  const page = clampPage(selected, count);
  const pending = needsMoreForPage(records, page, perPage);
  const { loading, error, loadMore } = records;
  const loadMoreRef = useRef(loadMore);
  useEffect(() => {
    loadMoreRef.current = loadMore;
  });

  useEffect(() => {
    if (pending && !loading && !error) loadMoreRef.current();
  }, [pending, loading, error]);

  return {
    page,
    count,
    items: pageItems(records.items, page, perPage),
    /** 그 쪽을 채우는 중이면 true. 목록 자리에 자리 표시를 그린다 */
    loading: loading || (pending && !error),
    goTo: (next: number) => setSelected(clampPage(next, count)),
  };
}
