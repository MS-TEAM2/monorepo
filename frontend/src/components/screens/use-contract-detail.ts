"use client";

import { useEffect, useState } from "react";

import { getContract, type ContractDetail } from "@/lib/api/contracts";
import { loadFailure, type LoadFailure } from "@/lib/contract-failure";

type Loaded = { id: string; attempt: number } & (
  { detail: ContractDetail; failure: null } | { detail: null; failure: LoadFailure }
);

/** 계약 상세(A16). 불러오는 중이면 `current` 가 null 이고, `retry` 로 다시 조회한다 */
export function useContractDetail(contractId: string | null) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!contractId) return;
    const controller = new AbortController();
    getContract(contractId, controller.signal).then(
      (detail) => {
        if (!controller.signal.aborted) setLoaded({ id: contractId, attempt, detail, failure: null });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setLoaded({ id: contractId, attempt, detail: null, failure: loadFailure(error) });
        }
      },
    );
    return () => controller.abort();
  }, [contractId, attempt]);

  const current = loaded?.id === contractId && loaded.attempt === attempt ? loaded : null;
  const retry = () => setAttempt((count) => count + 1);
  return { current, retry };
}
