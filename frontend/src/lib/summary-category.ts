/**
 * 상권 요약에서 진단·계약서로 넘길 업종 1개 (SCRUM-212).
 * 요약 수치는 고른 업종 전체의 합계(A07)라서 업종을 따로 고르지 않는다. 이동할 때만 1개가 필요하다.
 *
 * - 지도에서 업종을 1개만 골랐으면 그 업종
 * - 여러 개(또는 전체)면 지금 진단용 업종이 후보에 있으면 그 업종, 없으면 첫 업종
 */
export function summaryCategoryFor<T extends { id: string }>({
  categories,
  allCategories,
  current,
}: {
  /** 지도에서 거르는 업종들. 빈 배열이면 전체 */
  categories: readonly T[];
  allCategories: readonly T[];
  /** 지금 진단용 업종 */
  current: T;
}): T {
  const choices = categories.length > 0 ? categories : allCategories;
  if (categories.length === 1) return categories[0] as T;
  return choices.find((c) => c.id === current.id) ?? (choices[0] as T) ?? current;
}
