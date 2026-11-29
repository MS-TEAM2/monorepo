import { publishedEntries } from "@/lib/checklist/validate";
import {
  CHECKLIST_PHASES,
  type ChecklistConditionKey,
  type ChecklistEntry,
  type ChecklistPhase,
  type ReportType,
} from "@/lib/checklist/types";
import type { CategoryId } from "@/lib/routes";

/**
 * 업종·신고 종류·조건으로 체크리스트 항목을 고른다 (스펙 specs/opening-checklist R1·R2·R4).
 */

/** 사용자가 고르는 조건의 문구 */
export const CHECKLIST_CONDITIONS: readonly { key: ChecklistConditionKey; label: string }[] = [
  { key: "franchise", label: "프랜차이즈 가맹점으로 열어요" },
  { key: "staff", label: "직원이나 아르바이트를 써요" },
  { key: "big", label: "매장이 100㎡ 이상이거나 지하층이에요" },
  { key: "lpg", label: "LPG 가스를 써요" },
  { key: "delivery", label: "배달앱에 입점해요" },
  { key: "alcohol", label: "술도 팔아요" },
];

export type ChecklistConditions = Record<ChecklistConditionKey, boolean>;

export const NO_CONDITIONS: ChecklistConditions = {
  franchise: false,
  staff: false,
  big: false,
  lpg: false,
  delivery: false,
  alcohol: false,
};

/** 업종에 이미 포함된 조건. 사용자가 끌 수 없다. */
export const CATEGORY_AUTO_CONDITIONS: Partial<Record<CategoryId, readonly ChecklistConditionKey[]>> = {
  pub_chicken: ["alcohol"],
};

/** 카페·패스트푸드에서 사용자가 고르는 신고 종류 (R2) */
export const SELECTABLE_REPORT_TYPES: readonly ReportType[] = ["휴게음식점", "일반음식점"];

/** 업종의 신고 종류. 카페·패스트푸드는 사용자가 고르므로 null (기획서 S12) */
export function reportTypeFor(category: CategoryId): ReportType | null {
  if (category === "cafe" || category === "fastfood") return null;
  if (category === "bakery") return "제과점";
  return "일반음식점";
}

/** 업종에 포함된 조건을 켠 값 */
export function effectiveConditions(category: CategoryId, conditions: ChecklistConditions): ChecklistConditions {
  const next = { ...conditions };
  (CATEGORY_AUTO_CONDITIONS[category] ?? []).forEach((key) => {
    next[key] = true;
  });
  return next;
}

/**
 * 화면에 보일 항목.
 * 실제 모드는 공식 원문과 대조한 항목만(R4), 예시 모드는 대조 전 항목도 보이되 화면이 예시임을 표시한다.
 */
export function entriesToShow(
  items: readonly ChecklistEntry[],
  { sampleMode }: { sampleMode: boolean },
): { entries: ChecklistEntry[]; sample: boolean } {
  if (!sampleMode) return { entries: publishedEntries(items), sample: false };
  return { entries: [...items], sample: items.some((item) => !item.verified) };
}

export type ChecklistGroup = {
  phase: ChecklistPhase;
  items: { entry: ChecklistEntry; matchedConditions: ChecklistConditionKey[] }[];
};

/**
 * 신고 종류가 맞는 항목만 남기고 시기 순서(계약 전 → 영업신고 전 → 개업 전후)로 묶는다.
 * 조건 키가 있는 항목(조건부는 항상 있음)은 고른 조건 중 하나라도 맞을 때만 넣는다. 항목이 없는 시기는 뺀다.
 */
export function buildChecklistGroups(
  entries: readonly ChecklistEntry[],
  reportType: ReportType,
  conditions: ChecklistConditions,
): ChecklistGroup[] {
  return CHECKLIST_PHASES.map((phase) => ({
    phase,
    items: entries
      .filter((entry) => entry.phase === phase && entry.reportTypes.includes(reportType))
      .map((entry) => ({
        entry,
        matchedConditions: (entry.condition.keys ?? []).filter((key) => conditions[key]),
      }))
      .filter(({ entry, matchedConditions }) => !entry.condition.keys?.length || matchedConditions.length > 0),
  })).filter((group) => group.items.length > 0);
}
