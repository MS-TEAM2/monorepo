"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { createSimulation } from "@/lib/api/diagnoses";
import { shouldSimulateRent, toRentSimulationRequest } from "@/lib/rent-slider";

/**
 * 월세 슬라이더를 놓을 때 A13을 한 번 부른다 (SCRUM-131).
 * 화면 숫자는 브라우저 계산(lib/profit.ts, 서버와 같은 산식)을 그대로 쓰고, 이 호출은 서버에 계산을 남긴다.
 * 빠르게 여러 번 놓으면 앞선 요청을 취소하고 마지막 결과만 반영한다. 실패해도 화면 값은 그대로다.
 */
export function useRentSimulation(diagnosisId: string | null) {
  const [syncing, setSyncing] = useState(false);
  const [failed, setFailed] = useState(false);
  const lastSentRef = useRef<number | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const commit = useCallback(
    (rentMan: number) => {
      if (!shouldSimulateRent({ diagnosisId, rentMan, lastSentRentMan: lastSentRef.current })) return;
      if (!diagnosisId) return;
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      lastSentRef.current = rentMan;
      setSyncing(true);
      setFailed(false);
      createSimulation(diagnosisId, toRentSimulationRequest(rentMan), controller.signal)
        .catch(() => {
          if (controller.signal.aborted) return;
          // 실패하면 다음에 같은 값으로 놓아도 다시 보낸다
          lastSentRef.current = null;
          setFailed(true);
        })
        .finally(() => {
          if (controllerRef.current === controller) setSyncing(false);
        });
    },
    [diagnosisId],
  );

  return { commit, syncing, failed };
}
