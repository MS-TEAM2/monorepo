/**
 * 상권 요약의 행정동 집계에 보여 줄 업종 1개 (A07은 업종 1개씩 본다).
 * 진단·계약서로 갈 때도 이 업종을 넘긴다 (SCRUM-212).
 *
 * - 지도에서 업종을 1개만 골랐으면 그 업종
 * - 여러 개(또는 전체)면 요약 칩에서 고른 업종, 고르지 않았으면 지금 진단용 업종이 후보에 있으면 그 업종, 없으면 첫 업종
 */
export function summaryCategoryFor<T extends { id: string }>({
  categories,
  allCategories,
  current,
  pickedId,
}: {
  /** 지도에서 거르는 업종들. 빈 배열이면 전체 */
  categories: readonly T[];
  allCategories: readonly T[];
  /** 지금 진단용 업종 */
  current: T;
  /** 요약 칩에서 고른 업종 ID. 조건이 바뀌면 화면이 null 로 넘긴다 */
  pickedId: string | null;
}): T {
  const choices = categories.length > 0 ? categories : allCategories;
  const picked = pickedId === null ? undefined : choices.find((c) => c.id === pickedId);
  if (picked) return picked;
  if (categories.length === 1) return categories[0] as T;
  return choices.find((c) => c.id === current.id) ?? (choices[0] as T) ?? current;
}
