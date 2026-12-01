/** S06 내 계약서 검토 기록 (SCRUM-197, 기획서 S06, API 명세서 A15·A32) */

import type { ContractList, ContractListItem } from "@/lib/api/contracts";
import { ApiError, ERROR_COPY, toErrorKind } from "@/lib/api/errors";
import type { FailureMessage } from "@/lib/contract-failure";
import type { ContractStage } from "@/lib/mock/startup/types";
import { contractResultHref, contractReviewHref, parseContractQuery } from "@/lib/routes";

/** 목록에서 한 번에 받는 계약 수. 아래의 올리기 칸이 너무 멀어지지 않게 작게 받는다 */
export const CONTRACT_PAGE_SIZE = 3;

export const CONTRACT_STATUS_LABELS: Record<ContractListItem["status"], string> = {
  processing: "분석 중",
  needs_review: "확인 필요",
  confirmed: "확인 완료",
  failed: "분석 실패",
};

/**
 * 목록을 보여 줄지. 올리기 단계이고 연결할 진단이 없을 때만이다.
 * `search` 가 null 이면 아직 주소를 읽지 못한 것이라(정적 HTML) 보여 주지 않는다.
 */
export function showsContractRecords(stage: ContractStage, search: string | null): boolean {
  if (stage !== "upload" || search === null) return false;
  return parseContractQuery(new URLSearchParams(search)).diagnosisId === null;
}

/** 기록을 다시 여는 주소. 확인을 마친 계약은 S08, 나머지(분석 중·실패·확인 필요)는 S07 이다 */
export function contractRecordHref({ id, status }: Pick<ContractListItem, "id" | "status">): string {
  return status === "confirmed" ? contractResultHref(id) : contractReviewHref(id);
}

export type ContractListState = {
  items: ContractListItem[];
  nextCursor: string | null;
  loading: boolean;
  failure: FailureMessage | null;
};

export const INITIAL_CONTRACT_LIST: ContractListState = { items: [], nextCursor: null, loading: true, failure: null };

/** 조회를 시작한다. 받아 둔 항목은 그대로 둔다 */
export function startContractPage(state: ContractListState): ContractListState {
  return { ...state, loading: true, failure: null };
}

/** 받은 쪽을 뒤에 이어 붙인다. 그 사이 계약이 늘어 겹친 항목은 한 번만 둔다 */
export function appendContractPage(state: ContractListState, page: ContractList): ContractListState {
  const seen = new Set(state.items.map((item) => item.id));
  return {
    items: [...state.items, ...page.items.filter((item) => !seen.has(item.id))],
    nextCursor: page.next_cursor,
    loading: false,
    failure: null,
  };
}

/** 실패해도 받아 둔 항목과 커서는 남겨, 같은 쪽부터 다시 불러온다. 예시 기록으로 바꾸지 않는다 */
export function failContractPage(state: ContractListState, error: unknown): ContractListState {
  return { ...state, loading: false, failure: contractListFailure(error) };
}

export function contractListFailure(error: unknown): FailureMessage {
  if (error instanceof ApiError) {
    if (error.status === 503) {
      return { title: "지금은 계약 기록을 불러올 수 없어요", description: "잠시 후 다시 불러와 주세요." };
    }
    if (error.status === 429) return { title: "요청이 많아요", description: "잠시 후 다시 시도해 주세요." };
    if (error.code === "terms_not_agreed") {
      return { title: "약관 동의가 필요해요", description: "약관에 동의한 뒤 다시 불러와 주세요." };
    }
  }
  const { title, description } = ERROR_COPY[toErrorKind(error)];
  return { title, description };
}

/** A15 가 409 contract_processing 일 때 찾는 분석 중 계약. 사용자당 1개다 */
export function findProcessingContract(items: readonly ContractListItem[]): ContractListItem | null {
  return items.find((item) => item.status === "processing") ?? null;
}
