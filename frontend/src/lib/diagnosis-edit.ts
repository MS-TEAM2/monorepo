import { getDiagnosis, listDiagnoses, type DiagnosisCreateRequest, type DiagnosisDetail } from "@/lib/api/diagnoses";
import { ApiError } from "@/lib/api/errors";

/**
 * 진단 입력값 고치기와 중복 저장 막기 (SCRUM-247).
 * 마지막으로 저장된(또는 불러온) 진단의 ID 와 그때의 A09 요청을 기억해 두고,
 * 같은 요청으로 다시 진단하기를 누르면 새로 저장하지 않고 그 진단을 다시 연다.
 */
export type SavedDiagnosisRequest = { id: string; request: DiagnosisCreateRequest };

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

/** 내 진단 중 가장 최신 1건(A10, 최신순)의 상세(A11). 진단이 없으면 not_found */
export async function loadLatestDiagnosis(): Promise<DiagnosisDetail> {
  const { items } = await listDiagnoses({ limit: 1 });
  const latest = items[0];
  if (!latest) throw new ApiError("not_found", null, "no_diagnosis");
  return getDiagnosis(latest.id);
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
