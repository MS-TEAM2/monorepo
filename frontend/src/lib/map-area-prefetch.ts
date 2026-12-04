import { loadAreaSummary, loadStoreList, summaryQueryFor } from "@/lib/area-data-cache";
import { dongCodeAt } from "@/lib/dong-at-point";
import { storeQueryFor } from "@/lib/map-area-data";
import type { LatLng } from "@/lib/mock/startup/geo";

/**
 * 상권 지도 데이터 미리 받기. 받은 응답은 `area-data-cache` 에 들어가고,
 * 핀이 그 자리에 꽂히면(또는 탭을 바꾸면) 지도 훅이 진행 중인 요청을 이어 받거나 캐시에서 바로 꺼낸다.
 * 실패는 조용히 넘긴다(핀이 꽂힌 뒤 평소대로 다시 받는다).
 */

export type PrefetchConditions = {
  pin: LatLng;
  radiusM: number;
  /** 지도에서 거른 업종. 비어 있으면 9종 전체 */
  categoryIds: readonly string[];
  allCategoryIds: readonly string[];
  authenticated: boolean;
};

const ignore = () => undefined;

/** 반경 기준 매장(A05) */
export function prefetchRadiusStores({ pin, radiusM, categoryIds }: PrefetchConditions): Promise<unknown> {
  return loadStoreList(storeQueryFor(pin, categoryIds, { kind: "radius", radiusM })).catch(ignore);
}

/** 행정동 기준 매장(A05). 동을 모르면 A04 로 먼저 알아낸다 */
export async function prefetchDongStores(
  { pin, radiusM, categoryIds }: PrefetchConditions,
  dongCode?: string | null,
): Promise<void> {
  try {
    const code = dongCode ?? (await dongCodeAt(pin.lat, pin.lng));
    if (code) await loadStoreList(storeQueryFor(pin, categoryIds, { kind: "dong", dongCode: code, radiusM }));
  } catch {
    // 미리 받기 실패는 무시한다
  }
}

/** 지도 요약(A07, 거른 업종 합산) */
export function prefetchSummary({
  pin,
  radiusM,
  categoryIds,
  allCategoryIds,
  authenticated,
}: PrefetchConditions): Promise<unknown> {
  return loadAreaSummary(summaryQueryFor(pin, radiusM, categoryIds, allCategoryIds), authenticated).catch(ignore);
}

/** 업종별 표(A07, 업종 하나씩) */
export function prefetchCategorySummaries(
  { pin, radiusM, authenticated }: PrefetchConditions,
  categoryIds: readonly string[],
): Promise<unknown> {
  return Promise.all(
    categoryIds.map((id) =>
      loadAreaSummary({ lat: pin.lat, lng: pin.lng, radius: radiusM, categories: [id] }, authenticated).catch(ignore),
    ),
  );
}

/**
 * 길게 누르는 동안 그 지점의 지도 데이터를 미리 받는다. 지금 보는 기준(반경·행정동)의 매장과 요약을 받는다.
 * `categoryRows` 는 업종별 표를 보고 있을 때 그 업종들이다
 */
export function prefetchMapAreaAt(
  conditions: PrefetchConditions,
  { area, categoryRows = [] }: { area: "radius" | "dong"; categoryRows?: readonly string[] },
): void {
  void prefetchSummary(conditions);
  void (area === "dong" ? prefetchDongStores(conditions) : prefetchRadiusStores(conditions));
  if (categoryRows.length > 0) void prefetchCategorySummaries(conditions, categoryRows);
}
