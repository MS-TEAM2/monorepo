"use client";

import { useEffect, useRef, useState } from "react";

import { getDiagnosis, listDiagnoses, type DiagnosisListItem } from "@/lib/api/diagnoses";
import { ERROR_COPY, toErrorKind } from "@/lib/api/errors";
import type { FailureMessage } from "@/lib/contract-failure";
import { appendDiagnoses, DIAGNOSIS_PAGE_SIZE, loadRents, type DiagnosisRent } from "@/lib/contract-link";

type ListState = {
  items: DiagnosisListItem[];
  nextCursor: string | null;
  loading: boolean;
  failure: FailureMessage | null;
};

const INITIAL: ListState = { items: [], nextCursor: null, loading: true, failure: null };

/**
 * 연결할 진단 목록(A10)과 항목별 입력 월세(A11). 월세는 목록을 먼저 보여 준 뒤 채운다.
 * `rents` 에 없으면 확인 중이고 null 이면 불러오지 못한 것이다. 화면이 닫히면 남은 조회를 멈춘다.
 */
export function useDiagnosisOptions() {
  const [list, setList] = useState<ListState>(INITIAL);
  const [rents, setRents] = useState<Readonly<Record<string, DiagnosisRent | null>>>({});
  const [request, setRequest] = useState<{ cursor: string | null; attempt: number }>({ cursor: null, attempt: 0 });
  const lifetime = useRef<AbortController | null>(null);

  // 월세 조회는 다음 쪽을 받아도 이어 가고, 화면이 닫힐 때만 멈춘다. 목록 조회보다 먼저 선언한다
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    let ignore = false;
    const signal = lifetime.current?.signal;
    listDiagnoses({ limit: DIAGNOSIS_PAGE_SIZE, cursor: request.cursor ?? undefined }).then(
      (page) => {
        if (ignore) return;
        setList((previous) => ({
          items: appendDiagnoses(previous.items, page.items),
          nextCursor: page.next_cursor,
          loading: false,
          failure: null,
        }));
        void loadRents(
          page.items.map((item) => item.id),
          {
            load: getDiagnosis,
            signal,
            onRent: (id, rent) => setRents((previous) => ({ ...previous, [id]: rent })),
          },
        );
      },
      (error: unknown) => {
        if (ignore) return;
        const { title, description } = ERROR_COPY[toErrorKind(error)];
        setList((previous) => ({ ...previous, loading: false, failure: { title, description } }));
      },
    );
    return () => {
      ignore = true;
    };
  }, [request]);

  const load = (cursor: string | null) => {
    setList((previous) => ({ ...previous, loading: true, failure: null }));
    setRequest((previous) => ({ cursor, attempt: previous.attempt + 1 }));
  };

  return {
    ...list,
    rents,
    loadMore: () => load(list.nextCursor),
    retry: () => load(request.cursor),
  };
}
