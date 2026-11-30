/** 계약 조회(A16)·조건 저장(A17) 실패를 화면에서 어떻게 알릴지 정한다 */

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
    description: "월세, 계약 시작일, 계약 종료일을 확인해 주세요.",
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
