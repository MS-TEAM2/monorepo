import { isMockMode } from "@/lib/api/mock";
import {
  NO_CONDITIONS,
  buildChecklistGroups,
  effectiveConditions,
  entriesToShow,
  reportTypeFor,
  type ChecklistConditions,
} from "@/lib/checklist/filter";
import items from "@/lib/checklist/items.json";
import type { ChecklistRecord } from "@/lib/checklist/progress";
import type { ChecklistConditionKey, ChecklistEntry, ChecklistPhase, ReportType } from "@/lib/checklist/types";
import { validateChecklist } from "@/lib/checklist/validate";
import type { CategoryId } from "@/lib/routes";

/**
 * 화면에 보이는 체크리스트 항목. 항목 파일은 빌드에 들어가는 정적 자료다. 형식이 틀리면 아무 항목도 보이지 않는다(validateChecklist).
 * 체크리스트 화면과 마이페이지 카드가 같은 항목으로 세어야 진행률이 어긋나지 않는다 (SCRUM-282).
 */
export const VISIBLE_CHECKLIST = entriesToShow(validateChecklist(items).items, { sampleMode: isMockMode() });

/** 기록에 남은 조건 키 목록 → 조건 선택값 */
export function conditionsFromKeys(keys: readonly ChecklistConditionKey[] = []): ChecklistConditions {
  return { ...NO_CONDITIONS, ...Object.fromEntries(keys.map((key) => [key, true])) };
}

/** 시기(로드맵 한 칸)별 진행 */
export type ChecklistPhaseProgress = { phase: ChecklistPhase; done: number; total: number };

export type ChecklistSummary = {
  category: CategoryId;
  /** 업종으로 정해지거나 사용자가 고른 신고 종류. 카페·패스트푸드에서 아직 안 골랐으면 null */
  reportType: ReportType | null;
  done: number;
  total: number;
  /** 0~100 정수 */
  percent: number;
  /** 할 일이 있는 시기만, 시기 순서대로 (계약 전 → 영업신고 전 → 개업 전후) */
  phases: ChecklistPhaseProgress[];
  /** 체크리스트 화면 순서로 아직 안 한 첫 항목. 모두 했거나 항목이 없으면 null */
  next: { phase: ChecklistPhase; title: string } | null;
};

/**
 * 기록의 진행률. 체크리스트 화면처럼 신고 종류·조건(업종 자동 조건 포함)에 맞는 항목만 센다.
 * 지금 항목에 없는 완료 id(항목이 빠졌거나 조건을 바꿈)는 세지 않는다.
 */
export function summarizeChecklist(
  record: ChecklistRecord,
  entries: readonly ChecklistEntry[] = VISIBLE_CHECKLIST.entries,
): ChecklistSummary {
  const reportType = reportTypeFor(record.category) ?? record.reportType;
  const conditions = effectiveConditions(record.category, conditionsFromKeys(record.conditions));
  const groups = reportType ? buildChecklistGroups(entries, reportType, conditions) : [];
  const doneIds = new Set(record.done);
  const phases = groups.map((group) => ({
    phase: group.phase,
    done: group.items.filter(({ entry }) => doneIds.has(entry.id)).length,
    total: group.items.length,
  }));
  const nextItem = groups.flatMap((group) => group.items).find(({ entry }) => !doneIds.has(entry.id));
  const done = phases.reduce((sum, phase) => sum + phase.done, 0);
  const total = phases.reduce((sum, phase) => sum + phase.total, 0);
  return {
    category: record.category,
    reportType,
    done,
    total,
    percent: total ? Math.round((done / total) * 100) : 0,
    phases,
    next: nextItem ? { phase: nextItem.entry.phase, title: nextItem.entry.title } : null,
  };
}
