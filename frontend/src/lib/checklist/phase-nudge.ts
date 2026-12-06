/**
 * 체크리스트 시기별 응원·안내 (체크리스트 고도화).
 * - 체크로 한 시기가 하나만 남거나(one-left) 다 채워지면(complete) 화면이 짧게 알려 준다
 * - 시기를 다 채우지 않고 다음 시기로 넘어가면 그 시기마다 처음 한 번만 남은 항목을 안내한다.
 *   한 번 안내한 시기는 이 기기(localStorage)에 남겨 다시 띄우지 않는다
 */

import type { ChecklistGroup } from "@/lib/checklist/filter";
import type { ChecklistPhaseProgress } from "@/lib/checklist/summary";
import type { ChecklistEntry, ChecklistPhase } from "@/lib/checklist/types";
import type { CategoryId } from "@/lib/routes";

/** 시기마다 체크한 수와 전체 수 */
export function phaseCounts(
  groups: readonly ChecklistGroup[],
  done: Readonly<Record<string, boolean>>,
): ChecklistPhaseProgress[] {
  return groups.map((group) => ({
    phase: group.phase,
    done: group.items.filter(({ entry }) => done[entry.id]).length,
    total: group.items.length,
  }));
}

export type PhaseMilestone = { kind: "one-left" | "complete"; phase: ChecklistPhase };

/**
 * 체크 한 번으로 생긴 시기의 변화. 체크가 늘어난 시기가 다 찼으면 complete, 하나 남았으면 one-left.
 * 항목이 하나뿐인 시기는 하나 남은 상태가 처음부터라 one-left 를 주지 않는다. 체크를 풀었으면 null
 */
export function phaseMilestone(
  before: readonly ChecklistPhaseProgress[],
  after: readonly ChecklistPhaseProgress[],
): PhaseMilestone | null {
  for (const [index, next] of after.entries()) {
    const prev = before[index];
    if (!prev || prev.phase !== next.phase || next.done <= prev.done) continue;
    if (next.done === next.total) return { kind: "complete", phase: next.phase };
    if (next.total > 1 && next.total - next.done === 1) return { kind: "one-left", phase: next.phase };
    return null;
  }
  return null;
}

/** 그 시기에서 아직 체크하지 않은 항목(화면 순서대로) */
export function remainingEntries(
  group: ChecklistGroup | undefined,
  done: Readonly<Record<string, boolean>>,
): ChecklistEntry[] {
  return group ? group.items.filter(({ entry }) => !done[entry.id]).map(({ entry }) => entry) : [];
}

/**
 * 다시 들어왔을 때 이어서 할 자리: 남은 항목이 있는 가장 앞 시기와 그 시기의 첫 빈 칸.
 * 체크는 순서대로 하지 않으므로 "마지막으로 체크한 칸 다음"이 아니라 "가장 앞의 빈 칸"을 고른다. 다 끝냈으면 null
 */
export function resumeTarget(
  groups: readonly ChecklistGroup[],
  done: Readonly<Record<string, boolean>>,
): { groupIndex: number; entryId: string } | null {
  for (const [groupIndex, group] of groups.entries()) {
    const first = remainingEntries(group, done)[0];
    if (first) return { groupIndex, entryId: first.id };
  }
  return null;
}

/**
 * 지금 시기 말고 아직 남은 항목이 있는 시기. 뒤쪽 시기를 먼저 보고, 뒤에 없으면 앞쪽에서 가장 앞 시기를 고른다.
 * 예: 2단계를 다 채웠는데 1단계에 2개가 남고 3단계는 끝났으면 1단계(남은 2개). 모두 끝났으면 null
 */
export function nextOpenGroup(
  groups: readonly ChecklistGroup[],
  done: Readonly<Record<string, boolean>>,
  current: number,
): { index: number; phase: ChecklistPhase; remaining: number } | null {
  const order = [...groups.keys()]
    .filter((index) => index > current)
    .concat([...groups.keys()].filter((index) => index < current));
  for (const index of order) {
    const remaining = remainingEntries(groups[index], done).length;
    if (remaining > 0) return { index, phase: groups[index].phase, remaining };
  }
  return null;
}

export const PHASE_NUDGE_KEY = "jcs.checklist.phase-nudge.v1";

export type NudgeStorage = Pick<Storage, "getItem" | "setItem">;

/** 업종마다 시기가 다르게 채워지므로 업종과 시기를 함께 기록한다 */
export const nudgeId = (category: CategoryId, phase: ChecklistPhase) => `${category}:${phase}`;

function readSeen(storage: NudgeStorage | null | undefined): string[] {
  try {
    const raw = storage?.getItem(PHASE_NUDGE_KEY);
    if (!raw) return [];
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/**
 * 다음 시기로 넘어갈 때 안내를 띄울지. 남은 항목이 있고 이 업종·시기에서 아직 안내하지 않았으면 true
 */
export function shouldNudgeOnLeave(
  storage: NudgeStorage | null | undefined,
  category: CategoryId,
  phase: ChecklistPhase,
  remaining: number,
): boolean {
  return remaining > 0 && !readSeen(storage).includes(nudgeId(category, phase));
}

/** 안내했다고 남긴다. 저장소를 못 쓰면(사생활 보호 모드 등) 다음에 한 번 더 뜰 수 있을 뿐이다 */
export function markNudgeSeen(
  storage: NudgeStorage | null | undefined,
  category: CategoryId,
  phase: ChecklistPhase,
): void {
  const id = nudgeId(category, phase);
  const seen = readSeen(storage);
  if (seen.includes(id)) return;
  try {
    storage?.setItem(PHASE_NUDGE_KEY, JSON.stringify([...seen, id]));
  } catch {
    // 무시한다
  }
}

/** 안내 창 제목. 절반 넘게 채웠으면 "거의 다 왔어요", 아니면 마치고 갈지 묻는다 */
export function nudgeTitle(phase: ChecklistPhase, remaining: number, total: number): string {
  return remaining * 2 <= total ? `${phase} 단계, 거의 다 왔어요` : `${phase} 단계를 마치고 갈까요?`;
}
