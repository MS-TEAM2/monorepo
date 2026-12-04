/**
 * 기록 목록의 `예시 데이터` 표시 (SCRUM-353).
 * 목록 전체가 아니라 예시 응답에 처음부터 들어 있는 예시 기록에만 붙인다.
 * 이 탭에서 직접 진단·검토해 만든 기록(새 ID)과 실제 서버 기록에는 붙이지 않는다.
 * 실제 서버 목록에는 예시 기록이 섞이지 않는다('예시 계약서로 둘러보기'·'둘러보기'는 서버에 기록을 만들지 않는다).
 */

import { usesMock } from "@/lib/api/mock";
import { SAMPLE_CONTRACT_LIST_IDS } from "@/lib/mock/contracts";
import { SAMPLE_DIAGNOSIS_LIST_IDS } from "@/lib/mock/diagnoses";
import type { RecordKind } from "@/lib/record-search";

const LIST_PATH: Record<RecordKind, string> = { diagnosis: "/api/v1/diagnoses", contract: "/api/v1/contracts" };
const SAMPLE_IDS: Record<RecordKind, ReadonlySet<string>> = {
  diagnosis: new Set(SAMPLE_DIAGNOSIS_LIST_IDS),
  contract: new Set(SAMPLE_CONTRACT_LIST_IDS),
};

/** 그 목록이 예시 응답이고, 처음부터 넣어 둔 예시 기록인지 */
export function isSampleRecord(kind: RecordKind, id: string): boolean {
  return usesMock(LIST_PATH[kind]) && SAMPLE_IDS[kind].has(id);
}
