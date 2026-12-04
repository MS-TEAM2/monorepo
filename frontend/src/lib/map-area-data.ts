import type { AreaSummary, CountValue, DongStats } from "@/lib/api/areas";
import { listStores, type StoreItem, type StoreList, type StoreQuery } from "@/lib/api/stores";
import { formatQuarter, TIME_SLOT_LABELS } from "@/lib/area-summary";
import { categoryLabel } from "@/lib/categories";
import { latLngToMapPoint, type LatLng } from "@/lib/mock/startup/geo";
import type { Store } from "@/lib/mock/startup/types";

/**
 * 상권 지도가 A05(매장)·A07(요약) 응답을 화면 모양으로 바꾸는 순수 로직 (SCRUM-294).
 * 지도는 예시 동 기준점(origin)을 중심으로 한 픽셀 좌표(x·y)로 그리므로 위경도를 그 좌표로 바꿔 준다.
 */

/**
 * A05 매장을 지도 매장으로 바꾼다.
 * 폐업 매장도 상호·업종을 가져간다. 상호는 서버가 한 글자를 가려서 주므로 그대로 쓴다.
 * `openedWithin1y` 는 API 가 인허가 연도만 주므로 기준일과 같은 해에 인허가한 매장으로 근사한다.
 * 정확한 최근 1년 개업 수는 A07 `opened_1y` 를 쓴다.
 */
export function toMapStore(item: StoreItem, origin: LatLng, baseDate: string | null): Store {
  const point = latLngToMapPoint({ lat: item.lat, lng: item.lng }, origin);
  if (item.status === "closed") {
    return {
      id: item.id,
      status: "closed_1y",
      name: item.name ?? "이름 없음",
      categoryLabel: categoryLabel(item.category_id),
      categoryId: item.category_id,
      ...(item.closed_on ? { closedOn: item.closed_on } : {}),
      ...point,
    };
  }
  const baseYear = baseDate === null ? null : Number(baseDate.slice(0, 4));
  return {
    id: item.id,
    status: "active",
    name: item.name ?? "이름 없음",
    categoryLabel: categoryLabel(item.category_id),
    categoryId: item.category_id,
    licenseYear: item.licensed_year,
    openedWithin1y: item.licensed_year !== null && baseYear !== null && item.licensed_year >= baseYear,
    ...point,
    lat: item.lat,
    lng: item.lng,
  };
}

export function toMapStores(list: StoreList, origin: LatLng): Store[] {
  return list.items.map((item) => toMapStore(item, origin, list.base_date));
}

/** 요약 창 반경·행정동 기준의 개수. 값이 없으면 null 로 두고 화면이 `-` 로 보여 준다 */
export type MapStats = {
  /** 영업 중 매장 수(A05 total). 업종을 여러 개 골랐으면 합계 */
  activeCount: number;
  /** 최근 1년 개업. 반경 탭은 A07 opened_1y(거른 업종, 없으면 9종 전체를 합산), 행정동 탭은 A05 opened_1y(그 동 경계 안) */
  opened1y: CountValue | null;
  /** 최근 1년 폐업(A05 closed_1y) */
  closed1y: CountValue;
};

/**
 * 개수를 정한다. 영업·폐업은 A05(반경 또는 `dong_code` 기준)에서 온다.
 * 개업은 반경 탭이면 A07, 행정동 탭이면 A05 에서 온다. A07 값은 반경 기준이라 행정동 탭에는 쓰지 않는다.
 * `openedSummary` 는 지도에서 거른 업종 전체(없으면 9종 전체)로 부른 A07 응답이다.
 */
export function toMapStats(
  list: StoreList,
  { openedSummary, area }: { openedSummary: AreaSummary | null; area: "radius" | "dong" },
): MapStats {
  return {
    activeCount: list.total,
    opened1y: area === "dong" ? list.opened_1y : (openedSummary?.radius_stats.opened_1y ?? null),
    closed1y: list.closed_1y,
  };
}

export type StoreScope = { kind: "radius"; radiusM: number } | { kind: "dong"; dongCode: string; radiusM: number };

/** 지금 탭에 맞는 A05 요청을 만든다. 행정동 탭은 `dong_code` 를 넘기고 클라이언트에서 경계로 거르지 않는다 */
export function storeQueryFor(center: LatLng, categories: readonly string[], scope: StoreScope): StoreQuery {
  return {
    lat: center.lat,
    lng: center.lng,
    radius: scope.radiusM,
    categories,
    ...(scope.kind === "dong" ? { dongCode: scope.dongCode } : {}),
  };
}

export type LoadedStores = { list: StoreList; stores: Store[] };

/** A05 를 불러 지도 매장까지 만든다. 훅이 이 함수를 부르고, 테스트는 요청 함수를 바꿔 끼운다 */
export async function loadMapStores(
  query: StoreQuery,
  origin: LatLng,
  { signal, fetchStores = listStores }: { signal?: AbortSignal; fetchStores?: typeof listStores } = {},
): Promise<LoadedStores> {
  const list = await fetchStores(query, signal);
  return { list, stores: toMapStores(list, origin) };
}

/** 행정동 탭에 보여 줄 A07 `dong_stats`. 값이 없는 항목은 null 로 두고 화면이 `자료 없음` 으로 보여 준다 */
export type DongView = {
  /** 예: 2026년 2분기 */
  quarter: string;
  /** 점포당 추정매출(만원). 단위가 검증되지 않았으면 null (A07 `sales_unit_verified`) */
  avgSalesMan: number | null;
  floatingPop: number | null;
  /** 분기 개업률·폐업률(%) */
  openRatePct: number | null;
  closeRatePct: number | null;
  /** 시간대별 유동인구 비중(%). 정해진 시간대 순서 */
  timeSlots: { slot: string; pct: number }[];
};

const toPercent = (rate: number | null) => (rate === null ? null : Number((rate * 100).toFixed(1)));

export function toDongView(stats: DongStats | null): DongView | null {
  if (!stats) return null;
  const byTime = stats.population_by_time;
  const slots = Object.keys(TIME_SLOT_LABELS).filter((key) => typeof byTime?.[key] === "number");
  const total = slots.reduce((sum, key) => sum + (byTime?.[key] ?? 0), 0);
  return {
    quarter: formatQuarter(stats.quarter),
    avgSalesMan:
      stats.sales_unit_verified && stats.avg_sales_per_store !== null
        ? Math.round(stats.avg_sales_per_store / 10_000)
        : null,
    floatingPop: stats.floating_population,
    openRatePct: toPercent(stats.open_rate),
    closeRatePct: toPercent(stats.close_rate),
    timeSlots: total > 0 ? slots.map((key) => ({ slot: key, pct: ((byTime?.[key] ?? 0) / total) * 100 })) : [],
  };
}
