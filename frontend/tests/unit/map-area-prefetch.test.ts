import { afterEach, describe, expect, it, vi } from "vitest";

import * as areas from "@/lib/api/areas";
import * as regions from "@/lib/api/regions";
import * as storesApi from "@/lib/api/stores";
import {
  areaSummaryCache,
  resetAreaDataCache,
  storeCacheKey,
  storeListCache,
  summaryCacheKey,
} from "@/lib/area-data-cache";
import { resetDongAtPointCache } from "@/lib/dong-at-point";
import { storeQueryFor } from "@/lib/map-area-data";
import { prefetchDongStores, prefetchMapAreaAt, prefetchRadiusStores } from "@/lib/map-area-prefetch";

const PIN = { lat: 37.5446, lng: 126.9517 };
const DONG = "11440565";
const conditions = {
  pin: PIN,
  radiusM: 500,
  categoryIds: ["cafe"],
  allCategoryIds: ["cafe", "korean"],
  authenticated: false,
};
const list: storesApi.StoreList = {
  total: 0,
  returned: 0,
  truncated: false,
  category_counts: [],
  opened_1y: { status: "unavailable", count: null, display: "-" },
  closed_1y: { status: "unavailable", count: null, display: "-" },
  base_date: null,
  items: [],
};

afterEach(() => {
  vi.restoreAllMocks();
  resetAreaDataCache();
  resetDongAtPointCache();
});

describe("상권 지도 미리 받기", () => {
  it("반경 기준: 길게 누른 지점의 매장(A05)·요약(A07)·업종별 요약을 캐시에 넣는다", async () => {
    const stores = vi.spyOn(storesApi, "listStores").mockResolvedValue(list);
    const summary = vi.spyOn(areas, "getAreaSummary").mockResolvedValue({} as areas.AreaSummary);
    prefetchMapAreaAt(conditions, { area: "radius", categoryRows: ["korean"] });
    await vi.waitFor(() => expect(summary).toHaveBeenCalledTimes(2));
    await vi.waitFor(() =>
      expect(storeListCache.peek(storeCacheKey(storeQueryFor(PIN, ["cafe"], { kind: "radius", radiusM: 500 })))).toBe(
        list,
      ),
    );
    expect(stores).toHaveBeenCalledTimes(1);
    expect(areaSummaryCache.peek(summaryCacheKey({ ...PIN, radius: 500, categories: ["cafe"] }, false))).toBeDefined();
    expect(
      areaSummaryCache.peek(summaryCacheKey({ ...PIN, radius: 500, categories: ["korean"] }, false)),
    ).toBeDefined();
  });

  it("행정동 기준: 동을 모르면 A04 로 알아낸 뒤 그 동의 매장을 받는다", async () => {
    vi.spyOn(regions, "resolveRegion").mockResolvedValue({
      dong_code: DONG,
      dong_name: "공덕동",
      gu_name: "마포구",
      supported: true,
    });
    const stores = vi.spyOn(storesApi, "listStores").mockResolvedValue(list);
    await prefetchDongStores(conditions);
    expect(stores).toHaveBeenCalledWith(expect.objectContaining({ dongCode: DONG }), expect.anything());
    expect(
      storeListCache.peek(storeCacheKey(storeQueryFor(PIN, ["cafe"], { kind: "dong", dongCode: DONG, radiusM: 500 }))),
    ).toBe(list);
  });

  it("실패해도 오류를 던지지 않고 캐시하지 않는다", async () => {
    vi.spyOn(storesApi, "listStores").mockRejectedValue(new Error("network"));
    await expect(prefetchRadiusStores(conditions)).resolves.toBeUndefined();
    expect(storeListCache.size).toBe(0);
  });
});
