import { particleRo } from "@/lib/korean-particle";

/** 상권 요약에서 진단·계약서로 넘어가기 전 확인 창. 진단과 계약서 검토는 업종 하나로만 한다 */
export type GoAction = "diagnose" | "contract";

/** 확인 창에서 고를 수 있는 업종: 3단계에서 고른 업종, 고르지 않았으면(전체) 9종 전체 */
export function goChoices<T>(categories: readonly T[], all: readonly T[]): readonly T[] {
  return categories.length > 0 ? categories : all;
}

/** 고른 업종이 하나뿐이면 그 업종(확인 창 없이 바로 간다), 여러 개·전체면 null(확인 창에서 하나를 고른다) */
export function initialPick<T>(categories: readonly T[]): T | null {
  return categories.length === 1 ? (categories[0] ?? null) : null;
}

/** 확인 창 제목. 예: `일식으로 진단하시겠습니까?`, 아직 고르지 않았으면 `어떤 업종으로 진단할까요?` */
export function goConfirmTitle(action: GoAction, picked: { label: string } | null): string {
  if (!picked) return action === "contract" ? "어떤 업종으로 계약서를 검토할까요?" : "어떤 업종으로 진단할까요?";
  const verb = action === "contract" ? "계약서를 검토할까요?" : "진단하시겠습니까?";
  return `${picked.label}${particleRo(picked.label)} ${verb}`;
}
