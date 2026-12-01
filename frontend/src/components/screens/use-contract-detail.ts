"use client";

import { useEffect, useRef, useState } from "react";

import { getContract, type ContractDetail } from "@/lib/api/contracts";
import { loadFailure, type LoadFailure } from "@/lib/contract-failure";
import { IDLE_POLL, startContractPolling, type ContractPoller, type PollState } from "@/lib/contract-progress";

type Loaded = { id: string; attempt: number } & (
  { detail: ContractDetail; failure: null } | { detail: null; failure: LoadFailure }
);

/**
 * 계약 상세(A16). 불러오는 중이면 `current` 가 null 이고, `retry` 로 처음부터 다시 조회한다.
 * 분석 중인 계약은 끝날 때까지 다시 조회한다. 그동안의 상태가 `poll` 이고, `checkNow` 는 바로 한 번 확인한다.
 * `holdPolling(true)` 는 계약을 삭제하는 동안 조회를 멈춰, 늦게 온 응답이 화면을 바꾸지 않게 한다.
 */
export function useContractDetail(contractId: string | null) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [polled, setPolled] = useState<{ id: string; attempt: number; state: PollState } | null>(null);
  const poller = useRef<ContractPoller | null>(null);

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
  const processing = current?.detail?.status === "processing";

  useEffect(() => {
    if (!contractId || !processing) return;
    const started = startContractPolling({
      load: (signal) => getContract(contractId, signal),
      onDetail: (detail) => setLoaded({ id: contractId, attempt, detail, failure: null }),
      onState: (state) => setPolled({ id: contractId, attempt, state }),
      onFailure: (error) => setLoaded({ id: contractId, attempt, detail: null, failure: loadFailure(error) }),
      page: document,
    });
    poller.current = started;
    return () => {
      started.stop();
      poller.current = null;
    };
  }, [contractId, attempt, processing]);

  const poll = polled?.id === contractId && polled.attempt === attempt ? polled.state : IDLE_POLL;
  const retry = () => setAttempt((count) => count + 1);
  const checkNow = () => poller.current?.checkNow();
  const holdPolling = (held: boolean) => (held ? poller.current?.pause() : poller.current?.resume());
  return { current, retry, poll, checkNow, holdPolling };
}
