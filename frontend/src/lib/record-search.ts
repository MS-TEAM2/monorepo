/**
 * 앱 사이드바의 최근 분석기록 (SCRUM-238 비교안, SCRUM-284).
 * 서버 목록(A10 진단·A32 계약)의 항목을 한 줄 항목으로 바꾸고, 진단·계약서를 최근 것부터 한 목록으로 합친다.
 */

import type { ContractListItem } from "@/lib/api/contracts";
import type { DiagnosisListItem } from "@/lib/api/diagnoses";
import { CATEGORIES } from "@/lib/mock/startup/data";

export type RecordKind = "diagnosis" | "contract";

export type RecordEntry =
  | { kind: "diagnosis"; id: string; title: string; createdAt: string; item: DiagnosisListItem }
  | { kind: "contract"; id: string; title: string; createdAt: string; item: ContractListItem };

export const KIND_LABEL: Record<RecordKind, string> = { diagnosis: "진단", contract: "계약서" };

function categoryLabel(id: string): string {
  return CATEGORIES.find((category) => category.id === id)?.label ?? id;
}

/** 주소에서 동 이름(…동, …가)을 꺼낸다. 없으면 주소 그대로 */
function dongOf(address: string): string {
  return address.split(/\s+/).find((word) => /(동|가)$/.test(word)) ?? address;
}

function diagnosisEntry(item: DiagnosisListItem): RecordEntry {
  const place = item.dong_name ?? dongOf(item.address);
  return {
    kind: "diagnosis",
    id: item.id,
    title: `${KIND_LABEL.diagnosis}: ${place} ${categoryLabel(item.category_id)}`,
    createdAt: item.created_at,
    item,
  };
}

function contractEntry(item: ContractListItem): RecordEntry {
  const place = item.diagnosis ? dongOf(item.diagnosis.address) : "진단 없이 검토";
  return {
    kind: "contract",
    id: item.id,
    title: `${KIND_LABEL.contract}: ${place}`,
    createdAt: item.created_at,
    item,
  };
}

/** 진단·계약서 기록을 최근 것부터 한 목록으로 */
export function recordEntries(diagnoses: DiagnosisListItem[], contracts: ContractListItem[]): RecordEntry[] {
  return [...diagnoses.map(diagnosisEntry), ...contracts.map(contractEntry)].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

/** 최근 기록 몇 개 (사이드바 `분석기록`) */
export function recentRecords(diagnoses: DiagnosisListItem[], contracts: ContractListItem[], limit = 3): RecordEntry[] {
  return recordEntries(diagnoses, contracts).slice(0, limit);
}
