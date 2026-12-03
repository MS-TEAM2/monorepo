import type { AreaSummary, CountValue } from "@/lib/api/areas";
import type { StoreList } from "@/lib/api/stores";
import { toDongView, type DongView } from "@/lib/map-area-data";
import type { Category } from "@/lib/mock/startup/types";

/**
 * 상권 요약의 업종별 표 (SCRUM-330). 업종을 여러 개(전체 포함) 고르면 합계 아래에 업종별로 나눠 보여 준다.
 * - 반경: 업종마다 따로 부른 A07 `radius_stats` (A07 은 업종을 여러 개 주면 합산하므로 업종별 값은 따로 부른다)
 * - 행정동 매장 수: A05 `category_counts` (영업만. 폐업 매장은 업종을 공개하지 않아 업종별 폐업·개업 수가 없다)
 * - 행정동 지표: 업종마다 따로 부른 A07 `dong_stats` (로그인했을 때만 온다)
 */

/** 매장 수 한 줄. 값이 없거나 아직 오지 않았으면 null */
export type StoreCounts = { active: number | null; opened: CountValue | null; closed: CountValue | null };
export type CategoryCountsRow = { category: Category; counts: StoreCounts };
export type CategoryDongRow = { category: Category; view: DongView | null };

const EMPTY: StoreCounts = { active: null, opened: null, closed: null };

/** A07 의 반경 합계 (영업 동일업종·1년 개업·1년 폐업) */
export function radiusCountsFrom(summary: AreaSummary | null | undefined): StoreCounts {
  if (!summary) return EMPTY;
  const { same_category_count, opened_1y, closed_1y } = summary.radius_stats;
  return { active: same_category_count, opened: opened_1y, closed: closed_1y };
}

/** 반경 업종별 표: 업종마다 부른 A07 응답에서 */
export function radiusRowsFrom(
  categories: readonly Category[],
  summaries: ReadonlyMap<string, AreaSummary>,
): CategoryCountsRow[] {
  return categories.map((category) => ({ category, counts: radiusCountsFrom(summaries.get(category.id)) }));
}

/** 행정동 업종별 표: A05 `category_counts` 의 영업 매장 수. 개업·폐업은 업종별로 오지 않아 비운다 */
export function dongStoreRowsFrom(categories: readonly Category[], list: StoreList | null): CategoryCountsRow[] {
  const counts = new Map(list?.category_counts.map((c) => [c.category_id, c.count]) ?? []);
  return categories.map((category) => ({
    category,
    counts: { active: list ? (counts.get(category.id) ?? 0) : null, opened: null, closed: null },
  }));
}

/** 행정동 업종별 지표(추정매출·개업률·폐업률): 업종마다 부른 A07 `dong_stats` 에서 */
export function dongIndicatorRowsFrom(
  categories: readonly Category[],
  summaries: ReadonlyMap<string, AreaSummary>,
): CategoryDongRow[] {
  return categories.map((category) => ({
    category,
    view: toDongView(summaries.get(category.id)?.dong_stats ?? null),
  }));
}
