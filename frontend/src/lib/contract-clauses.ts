/**
 * 읽어 낸 조항 전체 목록과 읽지 못한 조항 직접 추가(A47·A48)의 순수 로직 (SCRUM-381).
 * 판정·이유·질문은 서버가 준 값만 쓰고 화면에서 만들지 않는다.
 */

import { ApiError, ERROR_COPY, toErrorKind } from "@/lib/api/errors";
import type { FailureMessage } from "@/lib/contract-failure";
import type { ContractJudgments, Judgment } from "@/lib/contract-judgments";

/** 서버 한도(A47)와 같다 */
export const MAX_USER_CLAUSES = 20;
export const MAX_CLAUSE_LENGTH = 500;

export type ClauseSummary = {
  /** 읽어 낸 조항 + 직접 추가한 조항 */
  total: number;
  caution: number;
  check: number;
  ok: number;
  /** 직접 추가한 조항. 판정은 모두 확인 필요라 위 건수에도 들어 있다 */
  user: number;
};

export function clauseSummary(judgments: ContractJudgments): ClauseSummary {
  const summary: ClauseSummary = { total: judgments.items.length, caution: 0, check: 0, ok: 0, user: 0 };
  for (const item of judgments.items) {
    summary[item.verdict] += 1;
    if (item.source === "user") summary.user += 1;
  }
  return summary;
}

export function canAddClause(judgments: ContractJudgments): boolean {
  return clauseSummary(judgments).user < MAX_USER_CLAUSES;
}

/** 입력한 글. 앞뒤 공백을 지우고, 비었거나 500자를 넘으면 null 이다 */
export function clauseText(raw: string): string | null {
  const text = raw.trim();
  return text !== "" && text.length <= MAX_CLAUSE_LENGTH ? text : null;
}

/** 목록에 보여 줄 쪽. 직접 추가하면서 쪽을 적지 않은 조항은 0 이라 보여 줄 쪽이 없다("") */
export function clausePage(item: Pick<Judgment, "page_no" | "source">): string {
  if (item.source === "user") return item.page_no > 0 ? `${item.page_no}쪽` : "";
  return `계약서 ${item.page_no}쪽`;
}

const CLAUSE_COPY: Record<string, FailureMessage> = {
  contract_processing: { title: "아직 분석 중이에요", description: "분석이 끝난 뒤 다시 시도해 주세요." },
  contract_failed: { title: "분석에 실패한 계약이에요", description: "계약서를 다시 올려 주세요." },
  judgments_unavailable: { title: "조항 목록이 없는 계약이에요", description: "조항을 추가할 수 없어요." },
  clause_limit: {
    title: `조항은 ${MAX_USER_CLAUSES}개까지 추가할 수 있어요`,
    description: "빠진 조항이 많다면 계약서를 다시 올려 주세요.",
  },
};

/** 조항을 더하거나 지우다 실패했을 때 알릴 문구. 입력한 글은 그대로 둔다 */
export function clauseFailure(error: unknown): FailureMessage {
  if (error instanceof ApiError) {
    const copy = error.code ? CLAUSE_COPY[error.code] : undefined;
    if (copy) return copy;
    if (error.status === 404) {
      return { title: "조항을 찾을 수 없어요", description: "이미 지웠거나 보관 기간이 지났을 수 있어요." };
    }
  }
  const { title, description } = ERROR_COPY[toErrorKind(error)];
  return { title, description };
}
