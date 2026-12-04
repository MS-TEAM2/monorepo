import type { DiagnosisCreateRequest } from "@/lib/api/diagnoses";

/**
 * 같은 진단의 중복 저장 막기 (SCRUM-247). 진단한 뒤에는 입력값을 바꿀 수 없다.
 * 마지막으로 저장된(또는 불러온) 진단의 ID 와 그때의 A09 요청을 기억해 두고,
 * 같은 요청으로 다시 진단하기를 누르면 새로 저장하지 않고 그 진단을 다시 연다.
 */
export type SavedDiagnosisRequest = { id: string; request: DiagnosisCreateRequest };

/**
 * 지운 진단(A39) 중에 지금 들고 있는 진단이 있는지 (SCRUM-344). 있으면 그 ID 를 비워야 한다.
 * 남겨 두면 같은 값으로 다시 진단할 때 지운 진단을 다시 열거나(A11 404), 계약서를 지운 진단에 연결하려 한다(A15 404)
 */
export function holdsDeletedDiagnosis(
  deletedIds: readonly string[],
  held: { heldId: string | null; savedId: string | null },
): boolean {
  return deletedIds.some((id) => id === held.heldId || id === held.savedId);
}

/** 두 A09 요청이 같은지. 위치·업종·면적·비용 중 하나라도 다르면 다르다 */
export function sameDiagnosisRequest(a: DiagnosisCreateRequest, b: DiagnosisCreateRequest): boolean {
  return stableStringify(a) === stableStringify(b);
}

/** 지금 보낼 요청이 저장된 진단과 같으면 그 진단 ID, 아니면 null(새로 저장) */
export function reusableDiagnosisId(
  saved: SavedDiagnosisRequest | null,
  request: DiagnosisCreateRequest,
): string | null {
  return saved && sameDiagnosisRequest(saved.request, request) ? saved.id : null;
}

/** 키 순서와 상관없이 같은 값이면 같은 문자열 */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}
