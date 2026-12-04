import { getAreaSummary, type AreaSummary } from "@/lib/api/areas";
import { listStores, type StoreList, type StoreQuery } from "@/lib/api/stores";
import type { LatLng } from "@/lib/mock/startup/geo";

/**
 * 상권 지도 응답(A05 매장·A07 요약) 캐시.
 * 한 번 받은 조건은 페이지를 닫기 전까지 들고 있어 같은 조건을 다시 열면 기다리지 않고 바로 보여 준다.
 * 성공한 응답만 담는다. 오래 쓰지 않은 것부터 지워 개수를 넘지 않게 한다.
 * 같은 조건의 요청이 진행 중이면 새로 보내지 않고 그 요청을 나눠 쓴다(길게 누르는 동안 미리 보낸 요청을 핀이 꽂힌 뒤 이어 받는다).
 */
export class ResponseCache<T> {
  private readonly entries = new Map<string, T>();

  constructor(private readonly maxEntries: number) {}

  /** 담아 둔 응답. 없으면 undefined. 꺼낸 항목은 최근에 쓴 것으로 본다 */
  peek(key: string): T | undefined {
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: T): void {
    this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}

/** A05 는 매장을 최대 수백 건 담으므로 A07 보다 적게 둔다 */
export const storeListCache = new ResponseCache<StoreList>(60);
export const areaSummaryCache = new ResponseCache<AreaSummary>(200);

type Pending<T> = { promise: Promise<T>; controller: AbortController; users: number; keepAlive: boolean };

const pendingStores = new Map<string, Pending<StoreList>>();
const pendingSummaries = new Map<string, Pending<AreaSummary>>();

/**
 * 캐시에 있으면 그것을, 같은 조건이 진행 중이면 그 요청을, 둘 다 아니면 새로 받아 캐시에 넣는다.
 * `signal` 을 준 쪽이 모두 그만두면 요청을 취소한다. `signal` 없이 부른 쪽(미리 받기)이 있으면 끝까지 받는다.
 */
function sharedLoad<T>(
  cache: ResponseCache<T>,
  pending: Map<string, Pending<T>>,
  key: string,
  run: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const cached = cache.peek(key);
  if (cached !== undefined) return Promise.resolve(cached);
  if (signal?.aborted) return Promise.reject(signal.reason);
  let entry = pending.get(key);
  if (!entry) {
    const controller = new AbortController();
    const created: Pending<T> = {
      controller,
      users: 0,
      keepAlive: false,
      promise: run(controller.signal)
        .then((value) => {
          cache.set(key, value);
          return value;
        })
        .finally(() => {
          if (pending.get(key) === created) pending.delete(key);
        }),
    };
    // 아무도 기다리지 않다가 취소된 요청이 처리되지 않은 거부로 남지 않게 한다
    created.promise.catch(() => undefined);
    pending.set(key, created);
    entry = created;
  }
  const current = entry;
  if (!signal) {
    current.keepAlive = true;
    return current.promise;
  }
  current.users += 1;
  signal.addEventListener(
    "abort",
    () => {
      current.users -= 1;
      if (current.users === 0 && !current.keepAlive) {
        if (pending.get(key) === current) pending.delete(key);
        current.controller.abort();
      }
    },
    { once: true },
  );
  return current.promise;
}

/**
 * 같은 지점을 가리키는 좌표. 길게 누른 위경도가 지도 좌표를 거쳐 핀 위경도로 바뀌는 동안 생기는
 * 소수점 끝자리 오차를 흡수하려고 소수 7자리(약 1cm)로 맞춘다. 실제 조회 위치는 바꾸지 않는다
 */
const coordKey = (value: number) => Number(value.toFixed(7));

const sortedKey = (ids: readonly string[]) => [...ids].sort().join(",");

/** A05 조건 키. 업종 순서가 달라도 같은 조건으로 본다 */
export function storeCacheKey(query: StoreQuery): string {
  return JSON.stringify([
    coordKey(query.lat),
    coordKey(query.lng),
    query.radius,
    sortedKey(query.categories),
    query.dongCode ?? null,
    query.limit ?? null,
  ]);
}

export type SummaryQuery = { lat: number; lng: number; radius: number; categories: readonly string[] };

/**
 * A07 조건 키. 로그인하면 행정동 지표(dong_stats)가 함께 오므로 로그인 여부를 키에 넣는다.
 * 업종 하나로 부른 요약(업종별 표)과 지도에서 업종 하나만 고른 요약은 같은 키가 된다.
 */
export function summaryCacheKey(query: SummaryQuery, authenticated: boolean): string {
  return JSON.stringify([
    coordKey(query.lat),
    coordKey(query.lng),
    query.radius,
    sortedKey(query.categories),
    authenticated,
  ]);
}

/** 지도 요약(A07) 조건. 지도에서 거른 업종 전체를 합산하고, 거르지 않았으면 9종 전체를 합산한다 */
export function summaryQueryFor(
  pin: LatLng,
  radiusM: number,
  categoryIds: readonly string[],
  allCategoryIds: readonly string[],
): SummaryQuery {
  return {
    lat: pin.lat,
    lng: pin.lng,
    radius: radiusM,
    categories: categoryIds.length > 0 ? categoryIds : allCategoryIds,
  };
}

export function loadStoreList(
  query: StoreQuery,
  { signal, fetchStores = listStores }: { signal?: AbortSignal; fetchStores?: typeof listStores } = {},
): Promise<StoreList> {
  return sharedLoad(storeListCache, pendingStores, storeCacheKey(query), (s) => fetchStores(query, s), signal);
}

export function loadAreaSummary(
  query: SummaryQuery,
  authenticated: boolean,
  { signal, fetchSummary = getAreaSummary }: { signal?: AbortSignal; fetchSummary?: typeof getAreaSummary } = {},
): Promise<AreaSummary> {
  return sharedLoad(
    areaSummaryCache,
    pendingSummaries,
    summaryCacheKey(query, authenticated),
    (s) => fetchSummary({ lat: query.lat, lng: query.lng, radius: query.radius, category: query.categories }, s),
    signal,
  );
}

/** 테스트에서 캐시를 비운다 */
export function resetAreaDataCache(): void {
  storeListCache.clear();
  areaSummaryCache.clear();
  pendingStores.clear();
  pendingSummaries.clear();
}
