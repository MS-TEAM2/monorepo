/** S08 비교할 진단 고르기·연결 (SCRUM-196, 기획서 S08, API 명세서 A10·A11·A33) */

import type { ContractDiagnosisLinkRequest } from "@/lib/api/contracts";
import type { DiagnosisDetail, DiagnosisListItem } from "@/lib/api/diagnoses";
import { ApiError } from "@/lib/api/errors";
import { isDiagnosisMockMode, isMockMode } from "@/lib/api/mock";
import { formatMan } from "@/lib/mock/startup/calc";

/** 한 번에 받는 진단 수. 월세는 항목마다 A11 을 부르므로 작게 나눠 받는다 */
export const DIAGNOSIS_PAGE_SIZE = 5;
/** 동시에 부르는 A11 수 */
export const RENT_CONCURRENCY = 2;

export type DiagnosisRent = { monthlyRentKrw: number; vatIncluded: boolean };

export function rentLabel({ monthlyRentKrw, vatIncluded }: DiagnosisRent): string {
  return `입력 월세 ${formatMan(monthlyRentKrw)} (부가세 ${vatIncluded ? "포함" : "별도"})`;
}

/**
 * 진단 목록(A10)에는 입력 월세가 없어 상세(A11)로 채운다.
 * 실패한 항목은 월세만 비운다(null). 요청이 많거나(429) 로그인이 풀리면(401) 남은 항목은 부르지 않는다.
 */
export async function loadRents(
  ids: readonly string[],
  {
    load,
    onRent,
    signal,
    concurrency = RENT_CONCURRENCY,
  }: {
    load: (id: string, signal?: AbortSignal) => Promise<DiagnosisDetail>;
    onRent: (id: string, rent: DiagnosisRent | null) => void;
    signal?: AbortSignal;
    concurrency?: number;
  },
): Promise<void> {
  const queue = [...ids];
  const report = (id: string, rent: DiagnosisRent | null) => {
    if (!signal?.aborted) onRent(id, rent);
  };
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined && !signal?.aborted; id = queue.shift()) {
      try {
        const { costs } = await load(id, signal);
        report(id, { monthlyRentKrw: costs.monthly_rent, vatIncluded: costs.rent_vat_included });
      } catch (error) {
        report(id, null);
        if (error instanceof ApiError && (error.status === 429 || error.status === 401)) {
          queue.splice(0).forEach((rest) => report(rest, null));
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
}

/** 다음 쪽을 이어 붙인다. 그 사이 진단이 늘어 겹친 항목은 한 번만 둔다 */
export function appendDiagnoses(
  previous: readonly DiagnosisListItem[],
  next: readonly DiagnosisListItem[],
): DiagnosisListItem[] {
  const seen = new Set(previous.map((item) => item.id));
  return [...previous, ...next.filter((item) => !seen.has(item.id))];
}

/**
 * 이미 연결한 진단에서 업종이 다른 진단으로 바꾸는지.
 * 계약에는 업종이 없어 처음 연결할 때(현재 업종 null)는 안내하지 않는다.
 */
export function isOtherCategory(currentCategoryId: string | null, categoryId: string): boolean {
  return currentCategoryId !== null && currentCategoryId !== categoryId;
}

/** A33 연결·변경 본문. 지금과 다른 진단을 고르고 같은 자리임을 확인해야 만든다 */
export function buildLinkRequest(
  selectedId: string | null,
  currentId: string | null,
  samePlaceConfirmed: boolean,
): ContractDiagnosisLinkRequest | null {
  if (!selectedId || selectedId === currentId || !samePlaceConfirmed) return null;
  return { diagnosis_id: selectedId, same_place_confirmed: true };
}

/** 계약은 예시 응답인데 진단은 실제 서버인지. 비교 숫자가 연결한 진단의 비용이 아니라서 알린다 (SCRUM-241) */
export function usesSampleCostsForLiveDiagnosis(): boolean {
  return isMockMode() && !isDiagnosisMockMode();
}
