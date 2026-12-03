"use client";

import { useEffect, useMemo, useState } from "react";

import { getAreaSummary, type AreaSummary } from "@/lib/api/areas";
import { toErrorKind, type ApiErrorKind } from "@/lib/api/errors";
import type { StoreList } from "@/lib/api/stores";
import { loadMapStores, toMapStats, storeQueryFor, type MapStats } from "@/lib/map-area-data";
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
  /** 요약(A07)을 볼 업종 1개 */
  summaryCategoryId: string;
  /** A07 로 동을 아직 모르거나 A07 이 실패했을 때 행정동 조회에 쓰는 동 코드 */
  fallbackDongCode: string;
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
  /** 개업 수(A07 opened_1y)를 아직 받는 중 */
  openedLoading: boolean;
  /** 실패한 조회를 다시 보낸다 */
  retry: () => void;
};

type Answer<T> = { key: string; value: T | null; error: ApiErrorKind | null };

const NO_STORES: Store[] = [];

/**
 * 상권 지도의 매장(A05)과 요약(A07)을 불러온다 (SCRUM-294). 조건이 바뀌면 다시 조회하고 이전 요청은 취소한다.
 * 마지막 응답이 지금 조건에 대한 것이 아니면 조회 중으로 본다. 행정동 탭은 A07 `region.dong_code` 로 A05 를 조회한다.
 */
export function useMapAreaData(params: MapAreaParams): MapAreaData {
  const {
    radiusM,
    categoryIds,
    allCategoryIds,
    area,
    summaryCategoryId,
    fallbackDongCode,
    enabled,
    summaryEnabled,
    authenticated,
  } = params;
  // 호출하는 쪽이 렌더마다 새 객체를 만들어도 다시 조회하지 않도록 숫자 값으로만 비교한다
  const { lat: pinLat, lng: pinLng } = params.pin;
  const { lat: originLat, lng: originLng } = params.origin;
  const [reload, setReload] = useState(0);
  const [summaryAnswer, setSummaryAnswer] = useState<Answer<AreaSummary> | null>(null);
  const [openedAnswer, setOpenedAnswer] = useState<Answer<AreaSummary> | null>(null);
  const [storesAnswer, setStoresAnswer] = useState<Answer<{ list: StoreList; stores: Store[] }> | null>(null);

  const categoriesKey = categoryIds.join(",");
  const summaryKey = JSON.stringify([pinLat, pinLng, radiusM, summaryCategoryId, authenticated, reload]);

  useEffect(() => {
    if (!summaryEnabled) return;
    const controller = new AbortController();
    getAreaSummary({ lat: pinLat, lng: pinLng, radius: radiusM, category: summaryCategoryId }, controller.signal)
      .then((value) => setSummaryAnswer({ key: summaryKey, value, error: null }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setSummaryAnswer({ key: summaryKey, value: null, error: toErrorKind(error) });
      });
    return () => controller.abort();
    // 로그인 여부는 summaryKey 에 들어 있다. 로그인하면 같은 조건으로 다시 불러 행정동 지표를 받는다
  }, [summaryEnabled, pinLat, pinLng, radiusM, summaryCategoryId, summaryKey]);

  // 개업 수는 지도에서 거른 업종 전체(없으면 9종 전체)를 합산해 받는다. 업종이 1개면 위 요약 응답이 같은 값이다
  const allKey = allCategoryIds.join(",");
  const openedIds = categoriesKey === "" ? allKey : categoriesKey;
  const needsOpenedRequest = categoryIds.length !== 1;
  const openedKey = JSON.stringify([pinLat, pinLng, radiusM, openedIds, reload]);

  useEffect(() => {
    if (!summaryEnabled || !needsOpenedRequest || area !== "radius" || openedIds === "") return;
    const controller = new AbortController();
    getAreaSummary({ lat: pinLat, lng: pinLng, radius: radiusM, category: openedIds.split(",") }, controller.signal)
      .then((value) => setOpenedAnswer({ key: openedKey, value, error: null }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setOpenedAnswer({ key: openedKey, value: null, error: toErrorKind(error) });
      });
    return () => controller.abort();
  }, [summaryEnabled, needsOpenedRequest, area, pinLat, pinLng, radiusM, openedIds, openedKey]);

  const openedCurrent = openedAnswer?.key === openedKey ? openedAnswer : null;

  const summaryCurrent = summaryAnswer?.key === summaryKey ? summaryAnswer : null;
  const summary = summaryCurrent?.value ?? null;
  const summaryError = summaryCurrent?.error ?? null;

  // 행정동 탭은 핀이 놓인 동을 A07 로 알아낸다. 실패하면 화면이 알고 있는 동 코드로 대신 조회한다
  const dongCode = area === "dong" ? (summary?.region.dong_code ?? (summaryError ? fallbackDongCode : null)) : null;
  const waitingForDong = area === "dong" && dongCode === null;
  const storesKey = JSON.stringify([pinLat, pinLng, radiusM, categoriesKey, area, dongCode, reload]);

  useEffect(() => {
    if (!enabled || waitingForDong) return;
    const controller = new AbortController();
    const query = storeQueryFor(
      { lat: pinLat, lng: pinLng },
      categoriesKey === "" ? [] : categoriesKey.split(","),
      area === "dong" && dongCode !== null ? { kind: "dong", dongCode, radiusM } : { kind: "radius", radiusM },
    );
    loadMapStores(query, { lat: originLat, lng: originLng }, { signal: controller.signal })
      .then((value) => setStoresAnswer({ key: storesKey, value, error: null }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setStoresAnswer({ key: storesKey, value: null, error: toErrorKind(error) });
      });
    return () => controller.abort();
  }, [
    enabled,
    waitingForDong,
    pinLat,
    pinLng,
    originLat,
    originLng,
    radiusM,
    categoriesKey,
    area,
    dongCode,
    storesKey,
  ]);

  const storesCurrent = storesAnswer?.key === storesKey ? storesAnswer : null;
  const list = storesCurrent?.value?.list ?? null;
  const openedSummary = needsOpenedRequest ? (openedCurrent?.value ?? null) : summary;
  const stats = useMemo(() => (list ? toMapStats(list, { openedSummary, area }) : null), [list, openedSummary, area]);
  const openedLoading = summaryEnabled && (needsOpenedRequest ? openedCurrent === null : summaryCurrent === null);

  return {
    loading: enabled && storesCurrent === null,
    error: storesCurrent?.error ?? null,
    stores: storesCurrent?.value?.stores ?? NO_STORES,
    list,
    stats,
    summary,
    summaryLoading: summaryEnabled && summaryCurrent === null,
    summaryError,
    openedLoading,
    retry: () => setReload((n) => n + 1),
  };
}
