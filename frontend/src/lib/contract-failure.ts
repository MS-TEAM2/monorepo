/** 계약 조회(A16)·조건 저장(A17)·손익 반영(A18)·진단 연결(A33) 실패를 화면에서 어떻게 알릴지 정한다 */

import { ApiError, ERROR_COPY, toErrorKind } from "@/lib/api/errors";

export type FailureMessage = { title: string; description: string };

export type LoadFailure =
  /** 503: 조회를 쓸 수 없다. 사용자가 고르면 예시 결과를 보여 준다. 자동으로 바꾸지 않는다 */
  { kind: "example" } | ({ kind: "message"; retry: boolean } & FailureMessage);

const NOT_FOUND: FailureMessage = {
  title: "계약을 찾을 수 없어요",
  description: "삭제됐거나 보관 기간(30일)이 지났을 수 있어요.",
};
const RATE_LIMITED: FailureMessage = { title: "요청이 많아요", description: "잠시 후 다시 시도해 주세요." };

const SAVE_COPY: Record<string, FailureMessage> = {
  contract_processing: { title: "아직 분석 중이에요", description: "분석이 끝난 뒤 다시 저장해 주세요." },
  contract_failed: { title: "분석에 실패한 계약이에요", description: "계약서를 다시 올려 주세요." },
  terms_incomplete: {
    title: "꼭 확인할 조건이 빠졌어요",
    description: "월세와 계약 기간(시작일·종료일)을 확인해 주세요.",
  },
  invalid_term: { title: "형식이 맞지 않는 값이 있어요", description: "금액·날짜·비율을 다시 확인해 주세요." },
  rate_limited: RATE_LIMITED,
  terms_not_agreed: { title: "약관 동의가 필요해요", description: "약관에 동의한 뒤 다시 저장해 주세요." },
};

export function loadFailure(error: unknown): LoadFailure {
  if (error instanceof ApiError) {
    if (error.status === 503) return { kind: "example" };
    // 422 는 주소의 계약 ID 형식이 틀린 경우다
    if (error.status === 404 || error.status === 422) return { kind: "message", retry: false, ...NOT_FOUND };
    if (error.status === 429) return { kind: "message", retry: true, ...RATE_LIMITED };
  }
  const { title, description } = ERROR_COPY[toErrorKind(error)];
  return { kind: "message", retry: true, title, description };
}

/** 저장에 실패해도 입력한 값은 그대로 두고, 예시 데이터로 바꾸지 않는다 */
export function saveFailure(error: unknown): FailureMessage {
  if (error instanceof ApiError) {
    if (error.status === 503) {
      return { title: "지금은 저장할 수 없어요", description: "입력한 값은 그대로예요. 잠시 후 다시 눌러 주세요." };
    }
    if (error.status === 404) return NOT_FOUND;
    const copy = error.code ? SAVE_COPY[error.code] : undefined;
    if (copy) return copy;
    if (error.status === 429) return RATE_LIMITED;
  }
  const { title, description } = ERROR_COPY[toErrorKind(error)];
  return { title, description };
}

export type LinkFailure =
  /** 연결하다 받은 404: 고른 진단이 없는지 계약이 없는지 계약을 다시 조회해 확인한다 */
  | { kind: "check_contract" }
  /** 해제하거나 다시 조회하다 받은 404 */
  | { kind: "not_found" }
  /** 409 contract_processing·contract_failed: 계약 상태가 바뀌어 다시 조회한다 */
  | { kind: "reload" }
  /** 보던 연결과 비교를 그대로 두고 알린다 */
  | ({ kind: "message" } & FailureMessage);

/** 진단 연결·변경·해제(A33) 실패. `linking` 은 해제가 아니라 연결·변경인지 */
export function linkFailure(error: unknown, linking: boolean): LinkFailure {
  const message = (copy: FailureMessage): LinkFailure => ({ kind: "message", ...copy });
  if (error instanceof ApiError) {
    if (error.status === 404) return { kind: linking ? "check_contract" : "not_found" };
    if (error.code === "contract_processing" || error.code === "contract_failed") return { kind: "reload" };
    if (error.code === "same_place_unconfirmed") {
      return message({
        title: "같은 자리인지 확인해 주세요",
        description: "‘같은 자리의 계약서입니다’를 확인한 뒤 다시 눌러 주세요.",
      });
    }
    if (error.status === 503) {
      return message({
        title: "지금은 진단 연결을 바꿀 수 없어요",
        description: "연결은 그대로예요. 잠시 후 다시 눌러 주세요.",
      });
    }
    if (error.status === 429) return message(RATE_LIMITED);
    if (error.code === "terms_not_agreed") {
      return message({ title: "약관 동의가 필요해요", description: "약관에 동의한 뒤 다시 눌러 주세요." });
    }
  }
  const { title, description } = ERROR_COPY[toErrorKind(error)];
  return message({ title, description });
}

export type ApplyFailure =
  /** 409 contract_not_linked: 연결이 풀렸다. 보이던 비교를 지우고 알린다 */
  | { kind: "unlinked" }
  /** 409 contract_not_confirmed·contract_failed, 404: 계약 상태가 바뀌었다. 비교를 지우고 그 상태를 보여 준다 */
  | { kind: "needs_review" }
  | { kind: "failed" }
  | { kind: "not_found" }
  /** 입력과 이전 결과를 그대로 두고 알린다 */
  | ({ kind: "message" } & FailureMessage);

export function applyFailure(error: unknown): ApplyFailure {
  const message = (copy: FailureMessage): ApplyFailure => ({ kind: "message", ...copy });
  if (error instanceof ApiError) {
    if (error.code === "contract_not_linked") return { kind: "unlinked" };
    if (error.code === "contract_not_confirmed") return { kind: "needs_review" };
    if (error.code === "contract_failed") return { kind: "failed" };
    if (error.status === 404) return { kind: "not_found" };
    if (error.status === 503) {
      return message({
        title: "지금은 계산할 수 없어요",
        description: "입력한 값은 그대로예요. 잠시 후 다시 눌러 주세요.",
      });
    }
    // 종료 조건이 범위 밖이거나, 확인한 연 인상률이 100% 라 계산할 수 없다
    if (error.status === 422) {
      return message({
        title: "계산할 수 없는 값이 있어요",
        description: "종료 조건을 확인해 주세요. 확인한 연 인상률이 100%면 조건 확인에서 고쳐야 해요.",
      });
    }
    if (error.status === 429) return message(RATE_LIMITED);
    if (error.code === "terms_not_agreed") {
      return message({ title: "약관 동의가 필요해요", description: "약관에 동의한 뒤 다시 눌러 주세요." });
    }
  }
  const { title, description } = ERROR_COPY[toErrorKind(error)];
  return message({ title, description });
}
