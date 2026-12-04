"use client";

import { useEffect, useRef, useState } from "react";

import { getContract, type ContractDetail } from "@/lib/api/contracts";
import { ApiError } from "@/lib/api/errors";
import { loadFailure, type LoadFailure } from "@/lib/contract-failure";
import { IDLE_POLL, startContractPolling, type ContractPoller, type PollState } from "@/lib/contract-progress";
import { forgetTabPath } from "@/lib/tab-memory";

/** 불러오지 못한 이유. 계약이 만료·삭제돼 없으면(404) 탭이 그 주소로 다시 오지 않도록 기억을 지운다 (SCRUM-379) */
function failureOf(error: unknown): LoadFailure {
  // 404 는 계약이 없거나 만료·삭제됐고, 422 는 주소의 계약 ID 형식이 틀린 경우다(loadFailure 와 같은 기준)
  if (error instanceof ApiError && (error.status === 404 || error.status === 422)) forgetTabPath("/contract");
  return loadFailure(error);
}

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
          setLoaded({ id: contractId, attempt, detail: null, failure: failureOf(error) });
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
      onFailure: (error) => setLoaded({ id: contractId, attempt, detail: null, failure: failureOf(error) }),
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
