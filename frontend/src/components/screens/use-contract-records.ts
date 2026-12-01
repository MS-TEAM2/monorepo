"use client";

import { useEffect, useState } from "react";

import { listContracts } from "@/lib/api/contracts";
import {
  appendContractPage,
  CONTRACT_PAGE_SIZE,
  failContractPage,
  INITIAL_CONTRACT_LIST,
  startContractPage,
} from "@/lib/contract-records";

/** 내 계약 목록(A32). 계약 정보는 이 화면의 상태에만 두고 브라우저에 저장하지 않는다 */
export function useContractRecords() {
  const [list, setList] = useState(INITIAL_CONTRACT_LIST);
  const [request, setRequest] = useState<{ cursor: string | null }>({ cursor: null });

  useEffect(() => {
    const controller = new AbortController();
    listContracts({ limit: CONTRACT_PAGE_SIZE, cursor: request.cursor ?? undefined }, controller.signal).then(
      (page) => {
        if (!controller.signal.aborted) setList((previous) => appendContractPage(previous, page));
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setList((previous) => failContractPage(previous, error));
      },
    );
    return () => controller.abort();
  }, [request]);

  const load = (cursor: string | null) => {
    setList(startContractPage);
    setRequest({ cursor });
  };

  return {
    ...list,
    loadMore: () => load(list.nextCursor),
    retry: () => load(request.cursor),
  };
}
