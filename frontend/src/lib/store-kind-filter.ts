/**
 * 지도 범례의 영업·1년 내 폐업 토글 (SCRUM-360).
 * 켜진 종류의 매장만 지도에 그린다. 둘 다 켜기·둘 다 끄기·하나만 켜기 모두 가능하다.
 */

export type StoreKind = "active" | "closed_1y";

export type StoreKindFilter = Record<StoreKind, boolean>;

/** 처음에는 둘 다 켜져 있다 */
export const ALL_STORE_KINDS: StoreKindFilter = { active: true, closed_1y: true };

/** 한 종류를 켜거나 끈 새 필터 */
export function toggleStoreKind(filter: StoreKindFilter, kind: StoreKind): StoreKindFilter {
  return { ...filter, [kind]: !filter[kind] };
}

/** 하나도 켜져 있지 않다(지도에 매장이 하나도 안 그려진다) */
export function noStoreKindShown(filter: StoreKindFilter): boolean {
  return !filter.active && !filter.closed_1y;
}

/** 켜진 종류의 매장만 남긴다. 다 켜져 있으면 받은 배열을 그대로 돌려줘 다시 그리지 않게 한다 */
export function filterStoresByKind<T extends { status: StoreKind }>(
  stores: readonly T[],
  filter: StoreKindFilter,
): readonly T[] {
  if (filter.active && filter.closed_1y) return stores;
  return stores.filter((store) => filter[store.status]);
}
