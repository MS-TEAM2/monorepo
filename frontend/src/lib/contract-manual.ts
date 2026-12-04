/** FE-01 계약서 직접 작성. 입력 칸을 A41 본문으로 바꾸고, 저장 실패를 화면 문구로 바꾼다 */

import type { ContractManualCreateRequest } from "@/lib/api/contracts";
import { ApiError, ERROR_COPY, toErrorKind } from "@/lib/api/errors";
import type { FailureMessage } from "@/lib/contract-failure";
import { buildTermsRequest } from "@/lib/contract-terms";
import type { ContractField } from "@/lib/mock/startup/types";

/**
 * A41 본문. 조건은 A17 과 같은 검사(`buildTermsRequest`)를 통과한 것만 보낸다.
 * 서버가 422 로 거절할 값이면 보내지 않고 사유와 고칠 칸을 돌려준다.
 */
export function buildManualRequest(
  fields: readonly ContractField[],
  diagnosisId: string | null,
):
  | { body: ContractManualCreateRequest; error: null; field: null }
  | { body: null; error: string; field: string | null } {
  const request = buildTermsRequest(fields);
  if (request.body === null) return { body: null, error: request.error, field: request.field };
  const body: ContractManualCreateRequest = { terms: request.body.terms };
  if (diagnosisId !== null) body.diagnosis_id = diagnosisId;
  return { body, error: null, field: null };
}

export type ManualFailure =
  /** 고른 진단이 없어졌다. 연결 없이 만들 수 있게 안내한다 */
  | { kind: "diagnosis_not_found"; title: string; description: string }
  | { kind: "message"; title: string; description: string };

const MESSAGES: Record<string, FailureMessage> = {
  terms_incomplete: {
    title: "꼭 확인할 조건이 빠졌어요",
    description: "월세와 계약 기간(시작일·종료일)을 채워 주세요.",
  },
  invalid_term: { title: "형식이 맞지 않는 값이 있어요", description: "금액·날짜·비율을 다시 확인해 주세요." },
};

/** 저장에 실패해도 입력한 값은 그대로 둔다. 예시 데이터로 바꾸지 않는다 */
export function manualFailure(error: unknown, { linked }: { linked: boolean }): ManualFailure {
  if (error instanceof ApiError) {
    // 연결한 진단을 못 찾는 404 뿐이다. 연결하지 않았으면 이 API 는 404 를 주지 않는다
    if (error.status === 404 && linked) {
      return {
        kind: "diagnosis_not_found",
        title: "연결할 진단을 찾을 수 없어요",
        description: "삭제됐거나 보관 기간(30일)이 지났을 수 있어요. 연결 없이 저장할 수 있어요.",
      };
    }
    const copy = error.code ? MESSAGES[error.code] : undefined;
    if (copy) return { kind: "message", ...copy };
    if (error.status === 401) {
      return { kind: "message", title: "로그인이 필요해요", description: "로그인한 뒤 다시 저장해 주세요." };
    }
    if (error.status === 429) {
      return { kind: "message", title: "요청이 많아요", description: "잠시 후 다시 시도해 주세요." };
    }
    if (error.status === 503) {
      return {
        kind: "message",
        title: "지금은 저장할 수 없어요",
        description: "입력한 값은 그대로예요. 잠시 후 다시 눌러 주세요.",
      };
    }
  }
  const { title, description } = ERROR_COPY[toErrorKind(error)];
  return { kind: "message", title, description };
}
