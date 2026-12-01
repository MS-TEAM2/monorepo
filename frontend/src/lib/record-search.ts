/**
 * 앱 사이드바의 분석기록 목록과 단어 검색 (SCRUM-238 비교안).
 * 분석기록(lib/my-report)의 진단·계약서 기록을 한 줄 항목으로 바꾸고, 입력한 단어가 들어 있는 기록을 찾는다.
 * 계약서는 항목 이름·값·계약서 원문(근거 문장)까지 찾는다. 예: `권리금`, `부가가치세`, `공덕동`.
 * 이 브라우저에 있는 기록만 찾고 서버로 보내지 않는다.
 */

import { CATEGORIES } from "@/lib/mock/startup/data";
import { contractSnapshotFor, type ContractRecord, type DiagnosisRecord, type MyReports } from "@/lib/my-report";

export type RecordKind = "diagnosis" | "contract";

export type RecordEntry = {
  kind: RecordKind;
  id: string;
  /** 목록 한 줄. 예: `진단: 공덕동 한식` */
  title: string;
  createdAt: string;
  sample: boolean;
};

/** 찾은 기록. snippet 은 단어가 들어 있던 곳(주소, 계약서 항목·원문)이고, 제목에서 찾았으면 없다 */
export type RecordHit = RecordEntry & { snippet?: string };

export const KIND_LABEL: Record<RecordKind, string> = { diagnosis: "진단", contract: "계약서" };

function categoryLabel(id: string): string {
  return CATEGORIES.find((category) => category.id === id)?.label ?? id;
}

/** 주소에서 동 이름(…동, …가)을 꺼낸다. 없으면 주소 그대로 */
function dongOf(address: string): string {
  return address.split(/\s+/).find((word) => /(동|가)$/.test(word)) ?? address;
}

function diagnosisEntry(record: DiagnosisRecord): RecordEntry {
  return {
    kind: "diagnosis",
    id: record.id,
    title: `${KIND_LABEL.diagnosis}: ${record.dong_name} ${categoryLabel(record.category_id)}`,
    createdAt: record.created_at,
    sample: record.sample === true,
  };
}

function contractEntry(record: ContractRecord): RecordEntry {
  const place = record.diagnosis ? dongOf(record.diagnosis.address) : "진단 없이 검토";
  return {
    kind: "contract",
    id: record.id,
    title: `${KIND_LABEL.contract}: ${place}`,
    createdAt: record.created_at,
    sample: record.sample === true,
  };
}

/** 진단·계약서 기록을 최근 것부터 한 목록으로 */
export function recordEntries(reports: MyReports): RecordEntry[] {
  return [...reports.diagnoses.map(diagnosisEntry), ...reports.contracts.map(contractEntry)].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

/** 최근 기록 몇 개 (사이드바 `분석기록`) */
export function recentRecords(reports: MyReports, limit = 3): RecordEntry[] {
  return recordEntries(reports).slice(0, limit);
}

/** 띄어쓰기·대소문자를 무시하고 비교한다. `공덕 동`도 `공덕동`을 찾는다 */
export function normalizeQuery(text: string): string {
  return text.replace(/\s+/g, "").toLowerCase();
}

function contains(text: string, query: string): boolean {
  return normalizeQuery(text).includes(query);
}

/** 기록마다 찾을 글. 먼저 맞은 글을 snippet 으로 보여 준다 */
function searchableTexts(entry: RecordEntry, reports: MyReports): string[] {
  if (entry.kind === "diagnosis") {
    const record = reports.diagnoses.find((d) => d.id === entry.id);
    return record ? [record.address, `${KIND_LABEL.diagnosis} 창업 진단`] : [];
  }
  const record = reports.contracts.find((c) => c.id === entry.id);
  if (!record) return [];
  const fields = contractSnapshotFor(record, reports).fields.flatMap((field) => {
    const value = field.input || (field.value === null ? "" : String(field.value));
    return [value ? `${field.label} ${value}${field.numeric ? field.unit : ""}` : field.label, field.src];
  });
  return [
    ...(record.diagnosis ? [record.diagnosis.address, categoryLabel(record.diagnosis.category_id)] : []),
    ...fields,
    `${KIND_LABEL.contract} 임대차 계약서 검토`,
  ];
}

/** 단어가 들어 있는 기록을 최근 것부터. 빈 검색어면 빈 목록 */
export function searchRecords(reports: MyReports, query: string): RecordHit[] {
  const q = normalizeQuery(query);
  if (!q) return [];
  const hits: RecordHit[] = [];
  for (const entry of recordEntries(reports)) {
    if (contains(entry.title, q)) {
      hits.push(entry);
      continue;
    }
    const snippet = searchableTexts(entry, reports).find((text) => text && contains(text, q));
    if (snippet) hits.push({ ...entry, snippet });
  }
  return hits;
}

/**
 * 글에서 검색어에 맞는 부분을 나눈다. 띄어쓰기를 무시하고 찾으므로 원문의 띄어쓰기를 살린 채 표시할 수 있다.
 * 맞는 곳이 없으면 글 전체를 한 조각으로 돌려준다.
 */
export function highlightParts(text: string, query: string): { text: string; match: boolean }[] {
  const q = normalizeQuery(query);
  if (!q) return [{ text, match: false }];
  // 공백을 뺀 글자 위치 → 원문 위치
  const positions: number[] = [];
  let squeezed = "";
  for (let i = 0; i < text.length; i += 1) {
    if (/\s/.test(text[i] ?? "")) continue;
    positions.push(i);
    squeezed += (text[i] ?? "").toLowerCase();
  }
  const at = squeezed.indexOf(q);
  if (at < 0) return [{ text, match: false }];
  const start = positions[at] ?? 0;
  const end = (positions[at + q.length - 1] ?? start) + 1;
  return [
    { text: text.slice(0, start), match: false },
    { text: text.slice(start, end), match: true },
    { text: text.slice(end), match: false },
  ].filter((part) => part.text.length > 0);
}
