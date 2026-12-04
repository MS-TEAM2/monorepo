"use client";

import { useEffect, useMemo, useState } from "react";

import type { AreaSummary } from "@/lib/api/areas";
import { areaSummaryCache, loadAreaSummary, summaryCacheKey } from "@/lib/area-data-cache";
import type { LatLng } from "@/lib/mock/startup/geo";

type Answer = { key: string; summaries: ReadonlyMap<string, AreaSummary> };

const NONE: ReadonlyMap<string, AreaSummary> = new Map();

/**
 * 업종별 표에 쓸 A07 을 업종마다 한 번씩 부른다 (SCRUM-330). A07 은 업종을 여러 개 주면 합산해 주므로
 * 업종별 반경 개업·폐업 수와 행정동 지표는 업종 하나씩 따로 받아야 한다. 실패한 업종은 비워 두고 표에 `-` 로 보인다.
 * `categoryIds` 가 비어 있거나 enabled 가 false 면 부르지 않는다.
 * 받은 업종은 지도 요약과 같은 캐시에 쌓아 두고, 캐시에 없는 업종만 새로 부른다. 모두 있으면 바로 보여 준다.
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
  // 캐시에 이미 있는 업종. 모두 있으면 부르지 않고 바로 보여 준다
  const cached = useMemo(() => {
    const summaries = new Map<string, AreaSummary>();
    const missing: string[] = [];
    if (idsKey !== "") {
      for (const id of idsKey.split(",")) {
        const hit = areaSummaryCache.peek(
          summaryCacheKey({ lat, lng, radius: radiusM, categories: [id] }, authenticated),
        );
        if (hit) summaries.set(id, hit);
        else missing.push(id);
      }
    }
    return { summaries, missing };
  }, [lat, lng, radiusM, idsKey, authenticated]);

  useEffect(() => {
    if (!active || cached.missing.length === 0) return;
    const controller = new AbortController();
    const ids = cached.missing;
    void Promise.allSettled(
      ids.map((id) =>
        loadAreaSummary({ lat, lng, radius: radiusM, categories: [id] }, authenticated, { signal: controller.signal }),
      ),
    ).then((results) => {
      if (controller.signal.aborted) return;
      const summaries = new Map(cached.summaries);
      results.forEach((result, i) => {
        const id = ids[i];
        if (id && result.status === "fulfilled") summaries.set(id, result.value);
      });
      setAnswer({ key, summaries });
    });
    return () => controller.abort();
  }, [active, cached, lat, lng, radiusM, authenticated, key]);

  const summaries = cached.missing.length === 0 ? cached.summaries : answer?.key === key ? answer.summaries : null;
  return useMemo(() => ({ summaries: summaries ?? NONE, loading: active && summaries === null }), [summaries, active]);
}
