/**
 * S06 계약서 올리기의 파일 검사, 전송 형식, 실패 처리 (Notion 계약서 기획 R2, API 명세서 A15).
 * 형식·크기·쪽수는 서버도 검사한다. 여기서는 올리기 전에 알 수 있는 것만 거른다.
 */

import { ApiError, ERROR_COPY, toErrorKind } from "@/lib/api/errors";
import type { ContractStage } from "@/lib/mock/startup/types";

export const ACCEPTED_TYPES: readonly string[] = ["image/jpeg", "image/png", "application/pdf"];
/** 카메라 촬영은 사진만 받는다 */
export const CAMERA_TYPES: readonly string[] = ["image/jpeg", "image/png"];
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
/** 이미지 1장은 1쪽이고 PDF 는 1쪽 이상이라 파일 수가 이 값을 넘을 수 없다. PDF 실제 쪽수는 서버가 센다 */
export const MAX_PAGES = 10;

export type UploadFile = { name: string; size: number; type: string };

/** 올리기에서 조건 확인으로 넘기는 값. 파일은 미리보기용으로 메모리에만 둔다 (R10) */
export type ContractDraft = {
  files: readonly File[];
  /** 연결한 진단. 연결 없이 올렸으면 null */
  diagnosisId: string | null;
  /** A15 가 접수한 계약. 예시 계약서면 null */
  contractId: string | null;
};

export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

function fileError(file: UploadFile): string | null {
  if (!ACCEPTED_TYPES.includes(file.type)) return `${file.name}: JPG, PNG, PDF 파일만 올릴 수 있어요.`;
  if (file.size === 0) return `${file.name}: 빈 파일이에요. 다시 골라 주세요.`;
  if (file.size > MAX_FILE_BYTES) {
    return `${file.name}: ${formatFileSize(file.size)}예요. 파일당 10MB 이하로 줄여 주세요.`;
  }
  return null;
}

/**
 * 고른 파일을 뒤에 붙인다. 붙인 순서가 쪽 순서다.
 * 하나라도 조건에 맞지 않으면 아무것도 붙이지 않아 쪽이 빠진 채 올라가지 않게 한다.
 */
export function addContractFiles<T extends UploadFile>(
  current: readonly T[],
  incoming: readonly T[],
): { files: T[]; error: string | null } {
  const reject = (error: string) => ({ files: [...current], error });
  for (const file of incoming) {
    const error = fileError(file);
    if (error) return reject(error);
  }
  const files = [...current, ...incoming];
  if (files.length > MAX_PAGES) return reject(`한 번에 ${MAX_PAGES}쪽까지 올릴 수 있어요.`);
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_BYTES) {
    return reject("파일을 모두 합쳐 20MB 이하로 올려 주세요.");
  }
  return { files, error: null };
}

/** 진단 연결 상태. none 은 연결 없이 올린다 */
export type DiagnosisLinkStatus = "none" | "loading" | "ready" | "not_found" | "error";

/** 실제로 연결할 수 있는 진단. 찾을 수 없는 진단은 연결이 없는 것으로 본다 (연결을 해제하면 linkId 가 null 이다) */
export function linkableDiagnosisId(linkId: string | null, status: DiagnosisLinkStatus): string | null {
  return status === "not_found" ? null : linkId;
}

/**
 * 사용자가 X 로 연결을 끊은 진단. 탭을 옮겼다 와도 계약서 탭은 마지막 주소(`?diagnosis=`)를 다시 열어
 * 끊은 연결이 되살아나므로, 이 탭(메모리)에서는 다시 잇지 않는다. 새로 진단하거나 진단 결과에서 `계약서 검토`로
 * 다시 넘어오면 다시 잇는다(allowDiagnosisLink).
 * 새로고침하면 비워진다(저장소에 쓰지 않는다)
 */
const unlinkedDiagnoses = new Set<string>();

export function forgetDiagnosisLink(diagnosisId: string): void {
  unlinkedDiagnoses.add(diagnosisId);
}

/** 진단 결과에서 `계약서 검토`로 직접 넘어오면 전에 끊은 진단이라도 다시 잇는다 */
export function allowDiagnosisLink(diagnosisId: string): void {
  unlinkedDiagnoses.delete(diagnosisId);
}

export function isDiagnosisLinkForgotten(diagnosisId: string): boolean {
  return unlinkedDiagnoses.has(diagnosisId);
}

/** 테스트용: 끊은 연결 기억을 비운다 */
export function resetForgottenDiagnosisLinks(): void {
  unlinkedDiagnoses.clear();
}

/**
 * 계약 화면의 `진단 결과`가 여는 진단. 없으면 null.
 * 올리기 단계는 지금 연결하려는 진단이고, 그 뒤는 올릴 때 연결한 진단이다.
 */
export function reportDiagnosisId(
  stage: ContractStage,
  uploadLinkId: string | null,
  draft: ContractDraft | null,
): string | null {
  return stage === "upload" ? uploadLinkId : (draft?.diagnosisId ?? null);
}

/** 진단 결과에서 왔을 때 올리기부터 다시 시작할지. 같은 진단의 계약을 보던 중이면 그 단계를 둔다 */
export function restartsContract(diagnosisId: string, draft: ContractDraft | null): boolean {
  return draft?.diagnosisId !== diagnosisId;
}

export function canSubmitContract({
  consents,
  fileCount,
  link,
  submitting,
}: {
  consents: readonly boolean[];
  fileCount: number;
  link: DiagnosisLinkStatus;
  submitting: boolean;
}): boolean {
  const agreed = consents.length > 0 && consents.every(Boolean);
  // 진단을 불러오지 못했으면 사용자가 연결 없이 올리기를 고르기 전에는 올리지 않는다
  return agreed && fileCount > 0 && (link === "none" || link === "ready") && !submitting;
}

/** A15 multipart 본문 */
export function buildContractForm(
  files: readonly File[],
  { consentVersion, diagnosisId }: { consentVersion: string; diagnosisId: string | null },
): FormData {
  const form = new FormData();
  files.forEach((file) => form.append("files", file, file.name));
  form.append("consent_version", consentVersion);
  form.append("consented", "true");
  if (diagnosisId) form.append("diagnosis_id", diagnosisId);
  return form;
}

export type UploadFailure =
  /** 503: 분석을 쓸 수 없다. 사용자가 고르면 예시 결과를 보여 준다 */
  | { kind: "example" }
  /** 404: 연결하려던 진단이 없다 */
  | { kind: "diagnosis_not_found" }
  /** 409 contract_processing: 목록(A32)에서 분석 중인 계약을 찾아 안내한다 */
  | { kind: "processing" }
  | { kind: "message"; title: string; description: string };

const CODE_COPY: Record<string, { title: string; description: string }> = {
  file_too_large: { title: "파일이 너무 커요", description: "파일당 10MB, 합계 20MB 이하로 줄여 주세요." },
  unsupported_file: { title: "올릴 수 없는 형식이에요", description: "JPG, PNG, PDF 파일인지 확인해 주세요." },
  too_many_pages: { title: "쪽수가 너무 많아요", description: `모두 합쳐 ${MAX_PAGES}쪽까지 올릴 수 있어요.` },
  encrypted_file: { title: "암호가 걸린 PDF예요", description: "암호를 푼 PDF나 사진으로 다시 올려 주세요." },
  consent_required: {
    title: "동의 내용을 확인하지 못했어요",
    description: "동의 문구가 바뀌었을 수 있어요. 화면을 새로 고친 뒤 다시 동의해 주세요.",
  },
  rate_limited: { title: "요청이 많아요", description: "잠시 후 다시 시도해 주세요." },
  terms_not_agreed: { title: "약관 동의가 필요해요", description: "약관에 동의한 뒤 다시 올려 주세요." },
};

export function uploadFailure(error: unknown, { linked }: { linked: boolean }): UploadFailure {
  if (error instanceof ApiError) {
    if (error.status === 503) return { kind: "example" };
    if (error.status === 404 && linked) return { kind: "diagnosis_not_found" };
    if (error.code === "contract_processing") return { kind: "processing" };
    const copy = error.code ? CODE_COPY[error.code] : undefined;
    if (copy) return { kind: "message", ...copy };
    if (error.status === 429) return { kind: "message", ...CODE_COPY.rate_limited! };
  }
  const { title, description } = ERROR_COPY[toErrorKind(error)];
  return { kind: "message", title, description };
}
