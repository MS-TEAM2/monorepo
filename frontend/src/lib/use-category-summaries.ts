"use client";

import { useEffect, useMemo, useState } from "react";

import { getAreaSummary, type AreaSummary } from "@/lib/api/areas";
import type { LatLng } from "@/lib/mock/startup/geo";

type Answer = { key: string; summaries: ReadonlyMap<string, AreaSummary> };

const NONE: ReadonlyMap<string, AreaSummary> = new Map();

/**
 * 업종별 표에 쓸 A07 을 업종마다 한 번씩 부른다 (SCRUM-330). A07 은 업종을 여러 개 주면 합산해 주므로
 * 업종별 반경 개업·폐업 수와 행정동 지표는 업종 하나씩 따로 받아야 한다. 실패한 업종은 비워 두고 표에 `-` 로 보인다.
 * `categoryIds` 가 비어 있거나 enabled 가 false 면 부르지 않는다.
 */
export function useCategorySummaries({
  pin,
  radiusM,
  categoryIds,
  enabled,
  authenticated,
}: {
  pin: LatLng;
  radiusM: number;
  categoryIds: readonly string[];
  enabled: boolean;
  /** 로그인하면 dong_stats 가 함께 오므로 다시 부른다 */
  authenticated: boolean;
}): { summaries: ReadonlyMap<string, AreaSummary>; loading: boolean } {
  const { lat, lng } = pin;
  const idsKey = categoryIds.join(",");
  const key = JSON.stringify([lat, lng, radiusM, idsKey, authenticated]);
  const active = enabled && idsKey !== "";
  const [answer, setAnswer] = useState<Answer | null>(null);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const ids = idsKey.split(",");
    void Promise.allSettled(
      ids.map((id) => getAreaSummary({ lat, lng, radius: radiusM, category: id }, controller.signal)),
    ).then((results) => {
      if (controller.signal.aborted) return;
      const summaries = new Map<string, AreaSummary>();
      results.forEach((result, i) => {
        const id = ids[i];
        if (id && result.status === "fulfilled") summaries.set(id, result.value);
      });
      setAnswer({ key, summaries });
    });
    return () => controller.abort();
  }, [active, lat, lng, radiusM, idsKey, key]);

  const current = answer?.key === key ? answer : null;
  return useMemo(
    () => ({ summaries: current?.summaries ?? NONE, loading: active && current === null }),
    [current, active],
  );
}
