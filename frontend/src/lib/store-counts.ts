import type { RadiusStats, Store } from "@/lib/mock/startup/types";

/** 범위 안 매장 수: 영업, 영업 중 1년 안 개업, 1년 안 폐업 */
export function countStores(stores: readonly Store[], inside: (store: Store) => boolean): RadiusStats {
  let activeCount = 0;
  let open1yCount = 0;
  let close1yCount = 0;
  for (const store of stores) {
    if (!inside(store)) continue;
    if (store.status === "active") {
      activeCount += 1;
      if (store.openedWithin1y) open1yCount += 1;
    } else {
      close1yCount += 1;
    }
  }
  return { activeCount, open1yCount, close1yCount };
}

/**
 * 업종별 매장 수. 고른 업종 순서대로 한 줄씩 준다.
 * 경쟁은 같은 업종끼리 봐야 하므로, 업종을 여러 개 고르면 합계 아래에 이 표를 둔다
 */
export function countStoresByCategory<C extends { label: string }>(
  stores: readonly Store[],
  categories: readonly C[],
  inside: (store: Store) => boolean,
): { category: C; stats: RadiusStats }[] {
  return categories.map((category) => ({
    category,
    stats: countStores(
      stores.filter((store) => store.categoryLabel === category.label),
      inside,
    ),
  }));
}
