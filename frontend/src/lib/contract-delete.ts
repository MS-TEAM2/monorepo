import type { ContractDetail } from "@/lib/api/contracts";
import { ApiError, toErrorKind, type ApiErrorKind } from "@/lib/api/errors";
import type { DeletionOutcome } from "@/lib/api/users";

/** S08 계약 삭제(A19)로 지우는 자료 (스펙 specs/session-privacy R4). 확인 창에 그대로 보여 준다 */
export const CONTRACT_DELETION_TARGETS = [
  "확인한 계약 조건과 근거 원문",
  "위험 조항 결과와 질문",
  "이 계약으로 계산한 전후 비교",
] as const;

/** 분석 중·실패한 계약은 조건과 비교가 아직 없어 원본과 분석 기록을 지운다고 알린다 (R4·R5) */
export const ANALYSIS_DELETION_TARGETS = ["남아 있는 계약서 원본과 글자 인식 보관분", "이 계약의 분석 기록"] as const;

/** 확인 창의 설명과 삭제 대상. 모두 복구할 수 없고 연결한 진단은 남는다 */
export function contractDeleteConfirm(status: ContractDetail["status"]): {
  description: string;
  targets: readonly string[];
} {
  const description = "되돌릴 수 없어요. 아래 자료가 지워지고, 연결한 진단은 그대로 남아요.";
  if (status === "processing") {
    return { description: `진행 중인 분석을 취소해요. ${description}`, targets: ANALYSIS_DELETION_TARGETS };
  }
  if (status === "failed") return { description, targets: ANALYSIS_DELETION_TARGETS };
  return { description, targets: CONTRACT_DELETION_TARGETS };
}

/** 분석을 마치지 않은 상태. 화면은 분석 상태 화면이다 */
export const isUnanalyzed = (status: ContractDetail["status"]): boolean =>
  status === "processing" || status === "failed";

/** 분석 상태 화면에서 삭제한 뒤의 화면 제목과 단계 */
export const ANALYSIS_DELETED_FRAME = { title: "계약 기록 삭제", step: 0 } as const;

/** 삭제를 마친 뒤 화면. gone 은 이미 삭제됐거나 만료돼 서버가 404 를 준 경우다 */
export type ContractDeleted = DeletionOutcome | "gone";

export type ContractDeleteFailure =
  { kind: "deleted"; result: ContractDeleted } | { kind: "error"; error: ApiErrorKind };

/**
 * A19 오류를 화면 상태로 바꾼다.
 * - 404: 이미 삭제 중·만료·다른 계정의 계약. 어느 쪽이든 다시 볼 수 없으니 삭제를 마친 화면으로 보낸다.
 * - 403: 약관 동의 전이다. API 클라이언트가 동의 창을 띄우므로 동의 뒤 다시 시도할 수 있게 둔다.
 *   (공통 분류는 403 을 not_found 로 묶어 "자료를 찾을 수 없어요"가 되므로 따로 다룬다)
 * - 401 은 API 클라이언트가 로그인 화면으로 보낸다. 나머지는 공통 문구와 다시 시도.
 */
export function contractDeleteFailure(error: unknown): ContractDeleteFailure {
  if (error instanceof ApiError && error.status === 404) return { kind: "deleted", result: "gone" };
  if (error instanceof ApiError && error.status === 403) return { kind: "error", error: "server" };
  return { kind: "error", error: toErrorKind(error) };
}

export const CONTRACT_DELETED_COPY: Record<ContractDeleted, { title: string; description: string }> = {
  done: {
    title: "계약 기록을 삭제했어요",
    description: "이 계약 기록은 이제 볼 수 없어요. 연결한 진단은 그대로예요.",
  },
  deleting: {
    title: "삭제 처리 중",
    description: "지금부터 이 계약은 볼 수 없어요. 남은 원본 정리는 자동으로 이어서 해요. 연결한 진단은 그대로예요.",
  },
  gone: {
    title: "이미 삭제된 계약이에요",
    description: "삭제됐거나 보관 기간(30일)이 지나 더 볼 수 없어요.",
  },
};
