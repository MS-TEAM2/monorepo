import {
  CHECKLIST_CONDITION_KEYS,
  REPORT_TYPES,
  type ChecklistConditionKey,
  type ReportType,
} from "@/lib/checklist/types";
import { CATEGORY_IDS, type CategoryId } from "@/lib/routes";
import type { SessionStorageLike } from "@/lib/session";

/**
 * 체크리스트 기록의 이 브라우저 저장 (스펙 specs/opening-checklist R5, SCRUM-166).
 * 로그인 전에는 여기에만 둔다. 로그인하면 계정에도 저장한다(lib/checklist/account.ts, SCRUM-277).
 *
 * 팀 합의(2026-11-30): 사용자가 창업 업종을 정하고 쓴다고 보고 **1업종만** 기록한다.
 * 처음 고른 업종·신고 종류·조건과 완료 표시를 남겨, 화면을 나갔다 와도 그 체크리스트로 바로 돌아온다.
 * 다른 업종으로 바꾸면 이전 기록은 지운다(화면에서 확인받는다).
 *
 * 완료 표시는 항목 id 로 저장한다. id 는 바꾸지 않는 저장 키다(lib/checklist/README.md).
 * 저장소를 못 쓰거나 값이 깨져 있으면 기록이 없는 것으로 보고, 화면은 저장 없이 그대로 동작한다.
 */
export const CHECKLIST_STORAGE_KEY = "jcs.checklist.v1";

export type ChecklistRecord = {
  category: CategoryId;
  /** 카페·패스트푸드처럼 사용자가 고른 신고 종류. 업종으로 정해지면 null */
  reportType: ReportType | null;
  /** 고른 조건 키 */
  conditions: ChecklistConditionKey[];
  /** 완료한 항목 id */
  done: string[];
  /**
   * 모두 체크했을 때의 축하를 이미 보여 줬는지. 체크를 풀었다 다시 해도 한 번만 보여 준다.
   * 초기화하거나 업종을 바꿔 기록을 지우면 다시 보여 준다. 예전 기록에는 없어서 선택 값이다
   */
  celebrated?: boolean;
  /**
   * 로그인한 채 바꿨는데 아직 계정에 저장되지 않았는지(SCRUM-287). 계정 형식에 없고 이 브라우저에만 둔다.
   * 있으면 다음에 열 때 계정 기록 대신 이 기록을 계정에 올린다(lib/checklist/account.ts)
   */
  unsynced?: boolean;
};

function defaultStorage(): SessionStorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

type StorageOption = { storage?: SessionStorageLike | null };

const isCategoryId = (value: unknown): value is CategoryId =>
  typeof value === "string" && (CATEGORY_IDS as readonly string[]).includes(value);
const isReportType = (value: unknown): value is ReportType =>
  typeof value === "string" && (REPORT_TYPES as readonly string[]).includes(value);
const isConditionKey = (value: unknown): value is ChecklistConditionKey =>
  typeof value === "string" && (CHECKLIST_CONDITION_KEYS as readonly string[]).includes(value);
const isItemId = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/**
 * 값을 기록으로 바꾼다. 업종이 없거나 형식이 틀리면 null, 모르는 조건·잘못된 id 는 버린다.
 * 이 브라우저의 저장값과 계정 기록(A35) 모두 이 함수를 거친다
 */
export function toChecklistRecord(value: unknown): ChecklistRecord | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { category, reportType, conditions, done, celebrated, unsynced } = value as Record<string, unknown>;
  if (!isCategoryId(category)) return null;
  return {
    category,
    reportType: isReportType(reportType) ? reportType : null,
    conditions: Array.isArray(conditions) ? conditions.filter(isConditionKey) : [],
    done: Array.isArray(done) ? done.filter(isItemId) : [],
    // 보여 준 적이 있을 때만 남긴다
    ...(celebrated === true && { celebrated: true }),
    ...(unsynced === true && { unsynced: true }),
  };
}

/** 저장 문자열을 기록으로 바꾼다. 비었거나 JSON 이 아니면 null */
export function parseChecklistRecord(raw: string | null): ChecklistRecord | null {
  if (!raw) return null;
  try {
    return toChecklistRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function loadChecklistRecord({ storage = defaultStorage() }: StorageOption = {}): ChecklistRecord | null {
  try {
    return parseChecklistRecord(storage?.getItem(CHECKLIST_STORAGE_KEY) ?? null);
  } catch {
    return null;
  }
}

/** 기록을 저장한다. 실패해도 오류를 내지 않는다(이번 화면에서만 유지된다) */
export function saveChecklistRecord(record: ChecklistRecord, { storage = defaultStorage() }: StorageOption = {}): void {
  const value: ChecklistRecord = { ...record, done: [...new Set(record.done)].sort() };
  try {
    storage?.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // 저장하지 못하면 이번 화면에서만 유지된다
  }
}

export function clearChecklistRecord({ storage = defaultStorage() }: StorageOption = {}): void {
  try {
    storage?.removeItem(CHECKLIST_STORAGE_KEY);
  } catch {
    // 지우지 못해도 다음 저장이 덮어쓴다
  }
}

/**
 * 체크리스트에 들어올 때 기록과 넘겨받은 업종(`/guide?category=`)을 맞춘다 (SCRUM-246).
 * - 같은 업종이거나 넘겨받은 업종이 없으면 기록 그대로
 * - 다른 업종인데 체크한 항목이 없으면 지울 것이 없으니 기록을 쓰지 않고 넘겨받은 업종으로 새로 시작
 * - 다른 업종인데 체크한 항목이 있으면 기록을 지키고, 넘겨받은 업종으로 바꿀지 물어본다(suggested)
 */
export function resolveChecklistEntry(
  saved: ChecklistRecord | null,
  linkedCategory: CategoryId | null,
): { record: ChecklistRecord | null; suggested: CategoryId | null } {
  if (!saved || !linkedCategory || linkedCategory === saved.category) return { record: saved, suggested: null };
  if (saved.done.length === 0) return { record: null, suggested: null };
  return { record: saved, suggested: linkedCategory };
}
