/**
 * 기록에서 연 진단 결과(S05)의 진단 삭제 (A12). 확인 창 → 삭제 → 진단 전체 목록으로 돌아간다.
 */

import { ApiError, toErrorKind, type ApiErrorKind } from "@/lib/api/errors";
import { BULK_DELETE_CONFIRM } from "@/lib/record-selection";

/** 확인 창 설명. 선택 삭제와 같다: 되돌릴 수 없고, 연결한 계약서는 연결만 풀린다 (A12) */
export const DIAGNOSIS_DELETE_CONFIRM = BULK_DELETE_CONFIRM.진단;

export type DiagnosisDeleteFailure = { kind: "gone" } | { kind: "error"; error: ApiErrorKind };

/**
 * A12 오류를 화면 상태로 바꾼다.
 * - 404: 이미 삭제 중·만료·다른 계정의 진단. 다시 볼 수 없으니 지운 것으로 보고 목록으로 간다.
 * - 403: 약관 동의 전이다. API 클라이언트가 동의 창을 띄우므로 다시 시도로 둔다(lib/contract-delete 와 같다).
 */
export function diagnosisDeleteFailure(error: unknown): DiagnosisDeleteFailure {
  if (error instanceof ApiError && error.status === 404) return { kind: "gone" };
  if (error instanceof ApiError && error.status === 403) return { kind: "error", error: "server" };
  return { kind: "error", error: toErrorKind(error) };
}
