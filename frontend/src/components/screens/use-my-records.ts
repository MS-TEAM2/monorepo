"use client";

import { useEffect, useState } from "react";

import {
  appendRecordPage,
  failRecordPage,
  initialRecordPage,
  startRecordPage,
  type PageResponse,
} from "@/lib/record-pages";

type FetchPage<T> = (options: { limit?: number; cursor?: string }, signal?: AbortSignal) => Promise<PageResponse<T>>;

/**
 * 마이페이지 기록 목록(A10·A32)을 쪽 단위로 불러온다 (SCRUM-249).
 * 기록은 이 화면의 상태에만 두고 브라우저에 저장하지 않는다. 화면을 나가면 남은 조회를 멈춘다.
 * `fetchPage` 는 모듈에 있는 함수(listDiagnoses·listContracts)를 넘긴다.
 */
export function useRecordPages<T extends { id: string }>(fetchPage: FetchPage<T>, limit: number) {
  const [page, setPage] = useState(initialRecordPage<T>);
  // attempt 는 같은 커서로 다시 부를 때도 조회가 다시 돌게 한다
  const [request, setRequest] = useState({ cursor: null as string | null, attempt: 0 });

  useEffect(() => {
    const controller = new AbortController();
    fetchPage({ limit, cursor: request.cursor ?? undefined }, controller.signal).then(
      (response) => {
        if (!controller.signal.aborted) setPage((previous) => appendRecordPage(previous, response));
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
    /** 처음부터 다시 받는다(내 데이터를 지운 뒤 등) */
    reload: () => {
      setPage(initialRecordPage<T>());
      setRequest((previous) => ({ cursor: null, attempt: previous.attempt + 1 }));
    },
  };
}
