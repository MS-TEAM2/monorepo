"use client";

import { useEffect, useMemo, useState } from "react";

import type { AreaSummary } from "@/lib/api/areas";
import { toErrorKind, type ApiErrorKind } from "@/lib/api/errors";
import type { StoreList } from "@/lib/api/stores";
import {
  areaSummaryCache,
  loadAreaSummary,
  loadStoreList,
  storeCacheKey,
  storeListCache,
  summaryCacheKey,
} from "@/lib/area-data-cache";
import { toMapStats, toMapStores, storeQueryFor, type MapStats } from "@/lib/map-area-data";
import type { LatLng } from "@/lib/mock/startup/geo";
import type { Store } from "@/lib/mock/startup/types";

export type MapAreaParams = {
  /** 지도 좌표(x·y)의 기준점. 매장 위경도를 지도 좌표로 바꿀 때 쓴다 */
  origin: LatLng;
  /** 반경의 중심(핀) */
  pin: LatLng;
  radiusM: number;
  /** 지도에서 거르는 업종. 비어 있으면 9종 전체 */
  categoryIds: readonly string[];
  /** 9종 전체 ID. `categoryIds` 가 비었을 때 개업 수를 합산할 업종 */
  allCategoryIds: readonly string[];
  /** 반경 탭이면 반경으로, 행정동 탭이면 `dong_code` 로 A05 를 조회한다 */
  area: "radius" | "dong";
  /** A07 로 동을 아직 모르거나 A07 이 실패했을 때 행정동 조회에 쓰는 동 코드 */
  fallbackDongCode: string;
  /** A07 보다 먼저 알아낸 핀의 동 코드(A04 미리 조회). 있으면 A07 을 기다리지 않고 행정동 매장을 바로 조회한다 */
  earlyDongCode?: string | null;
  /** 지도에 매장을 그릴 때만 true. false 면 매장(A05)을 조회하지 않는다 */
  enabled: boolean;
  /** 상권 요약을 보일 때만 true. false 면 요약(A07)을 조회하지 않는다 */
  summaryEnabled: boolean;
  /** 로그인 여부. 로그인하면 A07 이 행정동 지표(dong_stats)를 함께 준다 */
  authenticated: boolean;
};

export type MapAreaData = {
  /** A05 조회 중(행정동 탭은 동을 알아내는 A07 을 기다리는 동안 포함) */
  loading: boolean;
  /** A05 오류. 요약(A07) 오류와 따로 둬서 요약이 실패해도 마커는 보여 준다 */
  error: ApiErrorKind | null;
  stores: Store[];
  list: StoreList | null;
  stats: MapStats | null;
  summary: AreaSummary | null;
  summaryLoading: boolean;
  summaryError: ApiErrorKind | null;
  /** 실패한 조회를 다시 보낸다 */
  retry: () => void;
};

type Answer<T> = { key: string; value: T | null; error: ApiErrorKind | null };

const NO_STORES: Store[] = [];

/**
 * 상권 지도의 매장(A05)과 요약(A07)을 불러온다 (SCRUM-294). 조건이 바뀌면 다시 조회하고 이전 요청은 취소한다.
 * 마지막 응답이 지금 조건에 대한 것이 아니면 조회 중으로 본다. 행정동 탭은 A07 `region.dong_code` 로 A05 를 조회한다.
 * 한 번 받은 조건은 캐시(`area-data-cache`)에 쌓아 두고, 같은 조건을 다시 열면 조회하지 않고 바로 보여 준다.
 * 매장이 다 뜨면 다른 기준(반경 ↔ 행정동)의 매장도 미리 받아 두어 탭을 바꾸면 바로 보여 준다.
 */
export function useMapAreaData(params: MapAreaParams): MapAreaData {
  const {
    radiusM,
    categoryIds,
    allCategoryIds,
    area,
    fallbackDongCode,
    earlyDongCode,
    enabled,
    summaryEnabled,
    authenticated,
  } = params;
  // 호출하는 쪽이 렌더마다 새 객체를 만들어도 다시 조회하지 않도록 숫자 값으로만 비교한다
  const { lat: pinLat, lng: pinLng } = params.pin;
  const { lat: originLat, lng: originLng } = params.origin;
  const [reload, setReload] = useState(0);
  const [summaryAnswer, setSummaryAnswer] = useState<Answer<AreaSummary> | null>(null);
  const [storesAnswer, setStoresAnswer] = useState<Answer<StoreList> | null>(null);

  const categoriesKey = categoryIds.join(",");
  const categories = useMemo(() => (categoriesKey === "" ? [] : categoriesKey.split(",")), [categoriesKey]);
  // 요약(A07)은 지도에서 거른 업종 전체(없으면 9종 전체)를 합산해 받는다
  const summaryIds = categoriesKey === "" ? allCategoryIds.join(",") : categoriesKey;
  const summaryKey = JSON.stringify([pinLat, pinLng, radiusM, summaryIds, authenticated, reload]);
  // 캐시 키에는 다시 시도 횟수를 넣지 않는다. 실패는 캐시하지 않으므로 다시 시도하면 새로 조회한다
  const summaryCached = useMemo(() => {
    const query = { lat: pinLat, lng: pinLng, radius: radiusM, categories: summaryIds.split(",") };
    return { query, value: areaSummaryCache.peek(summaryCacheKey(query, authenticated)) };
  }, [pinLat, pinLng, radiusM, summaryIds, authenticated]);

  useEffect(() => {
    if (!summaryEnabled || summaryCached.value) return;
    const controller = new AbortController();
    // 길게 누르는 동안 미리 보낸 같은 조건의 요청이 있으면 새로 보내지 않고 그것을 이어 받는다
    loadAreaSummary(summaryCached.query, authenticated, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setSummaryAnswer({ key: summaryKey, value, error: null });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setSummaryAnswer({ key: summaryKey, value: null, error: toErrorKind(error) });
      });
    return () => controller.abort();
    // 로그인 여부는 summaryKey 에 들어 있다. 로그인하면 같은 조건으로 다시 불러 행정동 지표를 받는다
  }, [summaryEnabled, summaryCached, authenticated, summaryKey]);

  const summaryCurrent: Answer<AreaSummary> | null = summaryCached.value
    ? { key: summaryKey, value: summaryCached.value, error: null }
    : summaryAnswer?.key === summaryKey
      ? summaryAnswer
      : null;
  const summary = summaryCurrent?.value ?? null;
  const summaryError = summaryCurrent?.error ?? null;

  // 핀이 놓인 동. A07 로 알아내고, 그 전에 A04 로 미리 알아낸 동이 있으면 그것을 쓴다
  const knownDongCode = summary?.region.dong_code ?? earlyDongCode ?? null;
  // 행정동 탭은 핀이 놓인 동으로 조회한다. A07 이 실패하면 화면이 알고 있는 동 코드로 대신 조회한다
  const dongCode = area === "dong" ? (knownDongCode ?? (summaryError ? fallbackDongCode : null)) : null;
  const waitingForDong = area === "dong" && dongCode === null;
  const storesKey = JSON.stringify([pinLat, pinLng, radiusM, categoriesKey, area, dongCode, reload]);
  const storesCached = useMemo(() => {
    const query = storeQueryFor(
      { lat: pinLat, lng: pinLng },
      categories,
      area === "dong" && dongCode !== null ? { kind: "dong", dongCode, radiusM } : { kind: "radius", radiusM },
    );
    return { query, value: storeListCache.peek(storeCacheKey(query)) };
  }, [pinLat, pinLng, radiusM, categories, area, dongCode]);

  useEffect(() => {
    if (!enabled || waitingForDong || storesCached.value) return;
    const controller = new AbortController();
    loadStoreList(storesCached.query, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setStoresAnswer({ key: storesKey, value, error: null });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setStoresAnswer({ key: storesKey, value: null, error: toErrorKind(error) });
      });
    return () => controller.abort();
  }, [enabled, waitingForDong, storesCached, storesKey]);

  const storesCurrent: Answer<StoreList> | null = storesCached.value
    ? { key: storesKey, value: storesCached.value, error: null }
    : storesAnswer?.key === storesKey
      ? storesAnswer
      : null;
  const list = storesCurrent?.value ?? null;
  const loaded = list !== null;

  // 지금 기준의 매장이 다 뜨면 다른 기준(반경 ↔ 행정동)의 매장을 뒤에서 미리 받아 둔다. 탭을 바꾸면 캐시에서 바로 보여 준다
  useEffect(() => {
    if (!enabled || !loaded) return;
    const pin = { lat: pinLat, lng: pinLng };
    if (area === "dong")
      void loadStoreList(storeQueryFor(pin, categories, { kind: "radius", radiusM })).catch(() => undefined);
    else if (knownDongCode)
      void loadStoreList(storeQueryFor(pin, categories, { kind: "dong", dongCode: knownDongCode, radiusM })).catch(
        () => undefined,
      );
  }, [enabled, loaded, area, pinLat, pinLng, categories, radiusM, knownDongCode]);

  // 지도 좌표는 기준점(origin)에 따라 달라지므로 캐시에는 응답만 두고 매장 좌표는 여기서 바꾼다
  const stores = useMemo(
    () => (list ? toMapStores(list, { lat: originLat, lng: originLng }) : NO_STORES),
    [list, originLat, originLng],
  );
  const stats = useMemo(
    () => (list ? toMapStats(list, { openedSummary: summary, area }) : null),
    [list, summary, area],
  );

  return {
    loading: enabled && storesCurrent === null,
    error: storesCurrent?.error ?? null,
    stores,
    list,
    stats,
    summary,
    summaryLoading: summaryEnabled && summaryCurrent === null,
    summaryError,
    retry: () => setReload((n) => n + 1),
  };
}
