import { describe, expect, it } from "vitest";

import { generateStores } from "@/lib/mock/startup/calc";
import { CATEGORIES, MAP_SCALE, INITIAL_PIN, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import type { Store } from "@/lib/mock/startup/types";
import { countStores, countStoresByCategory } from "@/lib/store-counts";

describe("매장 수 세기", () => {
  const neighborhood = NEIGHBORHOODS[0]!;
  const picked = [CATEGORIES[0]!, CATEGORIES[1]!];
  const stores = picked.flatMap((c) => generateStores(neighborhood, c));
  const inside = (store: Store) => Math.hypot(store.x - INITIAL_PIN.x, store.y - INITIAL_PIN.y) / MAP_SCALE <= 1000;

  it("영업·1년 개업·1년 폐업을 범위 안에서만 센다", () => {
    const all = countStores(stores, () => true);
    const near = countStores(stores, inside);
    expect(near.activeCount).toBeLessThanOrEqual(all.activeCount);
    expect(near.open1yCount).toBeLessThanOrEqual(near.activeCount);
    expect(countStores(stores, () => false)).toEqual({ activeCount: 0, open1yCount: 0, close1yCount: 0 });
  });

  it("업종별로 나눠 센 값을 더하면 합계와 같다 (폐업 매장도 업종이 있다)", () => {
    const total = countStores(stores, inside);
    const rows = countStoresByCategory(stores, picked, inside);
    expect(rows.map((r) => r.category)).toEqual(picked);
    for (const key of ["activeCount", "open1yCount", "close1yCount"] as const) {
      expect(rows.reduce((sum, r) => sum + r.stats[key], 0)).toBe(total[key]);
    }
  });
});
