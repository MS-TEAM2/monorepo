import { afterEach, describe, expect, it, vi } from "vitest";

import {
  areaSummaryCache,
  loadAreaSummary,
  loadStoreList,
  ResponseCache,
  resetAreaDataCache,
  storeCacheKey,
  storeListCache,
  summaryCacheKey,
  summaryQueryFor,
} from "@/lib/area-data-cache";

afterEach(() => resetAreaDataCache());

describe("상권 지도 응답 캐시", () => {
  it("담은 응답을 같은 키로 바로 꺼낸다", () => {
    const cache = new ResponseCache<number>(3);
    expect(cache.peek("a")).toBeUndefined();
    cache.set("a", 1);
    expect(cache.peek("a")).toBe(1);
  });

  it("개수를 넘으면 가장 오래 쓰지 않은 것부터 지운다", () => {
    const cache = new ResponseCache<number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.peek("a");
    cache.set("c", 3);
    expect(cache.size).toBe(2);
    expect(cache.peek("b")).toBeUndefined();
    expect(cache.peek("a")).toBe(1);
    expect(cache.peek("c")).toBe(3);
  });

  it("A05 키는 업종 순서와 상관없이 같고, 행정동·반경 조건이 다르면 다르다", () => {
    const base = { lat: 37.5, lng: 126.9, radius: 500 };
    expect(storeCacheKey({ ...base, categories: ["cafe", "korean"] })).toBe(
      storeCacheKey({ ...base, categories: ["korean", "cafe"] }),
    );
    expect(storeCacheKey({ ...base, categories: [] })).not.toBe(
      storeCacheKey({ ...base, categories: [], dongCode: "11440565" }),
    );
    expect(storeCacheKey({ ...base, categories: [] })).not.toBe(
      storeCacheKey({ ...base, radius: 300, categories: [] }),
    );
  });

  it("A07 키는 로그인 여부를 구분한다(로그인하면 행정동 지표가 함께 온다)", () => {
    const query = { lat: 37.5, lng: 126.9, radius: 500, categories: ["cafe"] };
    expect(summaryCacheKey(query, false)).not.toBe(summaryCacheKey(query, true));
    expect(summaryCacheKey(query, true)).toBe(summaryCacheKey({ ...query, categories: ["cafe"] }, true));
  });

  it("테스트용 초기화로 비운다", () => {
    storeListCache.set("k", {
      total: 0,
      returned: 0,
      truncated: false,
      category_counts: [],
      opened_1y: { status: "unavailable", count: null, display: "-" },
      closed_1y: { status: "unavailable", count: null, display: "-" },
      base_date: null,
      items: [],
    });
    resetAreaDataCache();
    expect(storeListCache.size).toBe(0);
  });
});

describe("진행 중인 요청 나눠 쓰기·미리 받기", () => {
  const query = { lat: 37.5446, lng: 126.9517, radius: 500, categories: ["cafe"] };
  const emptyList = {
    total: 0,
    returned: 0,
    truncated: false,
    category_counts: [],
    opened_1y: { status: "unavailable" as const, count: null, display: "-" },
    closed_1y: { status: "unavailable" as const, count: null, display: "-" },
    base_date: null,
    items: [],
  };

  /** 직접 끝낼 수 있는 요청 */
  function deferredFetch() {
    let resolve: (value: typeof emptyList) => void = () => undefined;
    const signals: AbortSignal[] = [];
    const fetchStores = vi.fn((_q: unknown, signal?: AbortSignal) => {
      if (signal) signals.push(signal);
      return new Promise<typeof emptyList>((res, rej) => {
        resolve = res;
        signal?.addEventListener("abort", () => rej(new Error("aborted")));
      });
    });
    return { fetchStores, signals, finish: () => resolve(emptyList) };
  }

  it("미리 보낸 요청이 진행 중이면 같은 조건은 새로 보내지 않고 이어 받는다", async () => {
    const { fetchStores, finish } = deferredFetch();
    const prefetch = loadStoreList(query, { fetchStores });
    const later = loadStoreList(query, { fetchStores, signal: new AbortController().signal });
    finish();
    await expect(Promise.all([prefetch, later])).resolves.toEqual([emptyList, emptyList]);
    expect(fetchStores).toHaveBeenCalledTimes(1);
    expect(storeListCache.size).toBe(1);
  });

  it("좌표 변환 오차(약 1cm 미만)는 같은 조건으로 본다", async () => {
    const { fetchStores, finish } = deferredFetch();
    const first = loadStoreList(query, { fetchStores });
    finish();
    await first;
    await loadStoreList({ ...query, lat: query.lat + 1e-12 }, { fetchStores });
    expect(fetchStores).toHaveBeenCalledTimes(1);
    expect(storeCacheKey(query)).not.toBe(storeCacheKey({ ...query, lat: query.lat + 0.0001 }));
  });

  it("기다리던 쪽이 모두 그만두면 요청을 취소하고, 미리 받기가 있으면 끝까지 받는다", async () => {
    const a = deferredFetch();
    const controller = new AbortController();
    void loadStoreList(query, { fetchStores: a.fetchStores, signal: controller.signal }).catch(() => undefined);
    controller.abort();
    expect(a.signals[0]?.aborted).toBe(true);

    const b = deferredFetch();
    const other = { ...query, radius: 300 };
    const prefetch = loadStoreList(other, { fetchStores: b.fetchStores });
    const viewer = new AbortController();
    void loadStoreList(other, { fetchStores: b.fetchStores, signal: viewer.signal }).catch(() => undefined);
    viewer.abort();
    expect(b.signals[0]?.aborted).toBe(false);
    b.finish();
    await expect(prefetch).resolves.toEqual(emptyList);
    expect(storeListCache.peek(storeCacheKey({ ...other }))).toEqual(emptyList);
  });

  it("A07 은 로그인 여부별로 담고, 업종 하나 요약은 업종별 표와 같은 캐시를 쓴다", async () => {
    const fetchSummary = vi.fn().mockResolvedValue({ region: { dong_code: "11440565" } });
    await loadAreaSummary(query, true, { fetchSummary });
    await loadAreaSummary({ ...query, categories: ["cafe"] }, true, { fetchSummary });
    await loadAreaSummary(query, false, { fetchSummary });
    expect(fetchSummary).toHaveBeenCalledTimes(2);
    expect(areaSummaryCache.peek(summaryCacheKey(query, true))).toBeDefined();
  });

  it("지도 요약 조건은 거른 업종이 없으면 9종 전체를 합산한다", () => {
    const pin = { lat: 37.5, lng: 126.9 };
    expect(summaryQueryFor(pin, 500, [], ["a", "b"]).categories).toEqual(["a", "b"]);
    expect(summaryQueryFor(pin, 500, ["a"], ["a", "b"]).categories).toEqual(["a"]);
  });
});
