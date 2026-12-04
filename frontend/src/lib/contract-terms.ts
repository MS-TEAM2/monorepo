/**
 * S07 계약 조건 확인의 값 변환과 검사 (Notion 계약서 기획 R3·R4, API 명세서 A16·A17).
 * 화면은 만원·%·"포함/별도"로 받고, API는 원·0–1·boolean 을 쓴다. 검사 규칙은 서버(A17)와 같게 둔다.
 */

import type { components } from "@/lib/api/schema";
import { categoryLabel } from "@/lib/categories";
import { formatMan, formatManAmount } from "@/lib/mock/startup/calc";
import type { AppliedContract, ContractField, YesNo } from "@/lib/mock/startup/types";

export type ContractTerm = components["schemas"]["ContractTerm"];
export type TermKey = ContractTerm["term_key"];
export type TermsUpdateRequest = components["schemas"]["ContractTermsUpdateRequest"];
type TermValue = TermsUpdateRequest["terms"][number]["confirmed_value"];

export const LOW_CONFIDENCE = 0.7;
const MAX_AMOUNT = 10_000_000_000;
const MAX_NOTICE_MONTHS = 120;
export const MAX_SCOPE_LENGTH = 500;

type FieldSpec = Pick<ContractField, "key" | "label" | "numeric" | "kind"> & { term: TermKey };

/** 화면의 칸과 API 조건 키. 순서는 테이블 정의서의 조건 키 순서다 */
const FIELD_SPECS: readonly FieldSpec[] = [
  { key: "deposit", term: "deposit", label: "보증금", numeric: true },
  { key: "rent", term: "monthly_rent", label: "월세 (차임)", numeric: true },
  { key: "mgmt", term: "management_fee", label: "월 관리비", numeric: true },
  { key: "vat", term: "rent_vat_included", label: "월세 부가세", numeric: false, kind: "vat" },
  { key: "start", term: "start_date", label: "계약 시작일", numeric: false, kind: "date" },
  { key: "end", term: "end_date", label: "계약 종료일", numeric: false, kind: "date" },
  { key: "raise", term: "annual_increase_rate", label: "연 월세 인상률", numeric: true },
  { key: "penalty", term: "early_termination", label: "중도해지 위약금", numeric: true, kind: "termination" },
  { key: "restore", term: "restoration", label: "원상복구비", numeric: true, kind: "restoration" },
];

/** 조건 키의 화면 이름. 조건 확인(S07)과 반영 결과(S08)가 같이 쓴다 */
export const termLabel = (key: TermKey) => FIELD_SPECS.find((spec) => spec.term === key)?.label ?? key;

/** A17 `complete: true` 에 확인이 꼭 필요한 칸 */
export const REQUIRED_FIELD_KEYS: readonly string[] = ["rent", "start", "end"];

/** 만원으로 딱 떨어지지 않는 금액은 반올림해 보이지 않게 원 단위 칸으로 받는다 */
function amountInput(krw: number | null): { unit: string; input: string } {
  if (krw === null) return { unit: "만원", input: "" };
  return krw % 10_000 === 0 ? { unit: "만원", input: String(krw / 10_000) } : { unit: "원", input: String(krw) };
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;
const toYesNo = (value: boolean | null): YesNo => (value === null ? "" : value ? "yes" : "no");
const fromYesNo = (value: YesNo | undefined): boolean | null => (value ? value === "yes" : null);

function emptyField(spec: FieldSpec): ContractField {
  const { key, label, numeric, kind } = spec;
  const unit = key === "raise" ? "%" : numeric ? "만원" : "";
  return { key, label, numeric, kind, unit, value: null, conf: 0, src: "", ok: false, input: "" };
}

/**
 * 값이 모두 빈 칸. 계약서 없이 직접 입력할 때 처음 보여 준다.
 * 읽어 온 값이 아니라 신뢰도가 없다. 신뢰도 정보 없음으로 두어 낮은 신뢰도 칸처럼 강조하지 않는다
 */
export function emptyContractFields(): ContractField[] {
  return FIELD_SPECS.map((spec) => ({ ...emptyField(spec), confUnknown: true }));
}

function withValue(field: ContractField, value: TermValue): ContractField {
  if (value === null || value === undefined) return field;
  if (typeof value === "object") {
    if ("allowed" in value) {
      return {
        ...field,
        ...amountInput(value.penalty_amount),
        detail: {
          allowed: toYesNo(value.allowed),
          noticeMonths: value.notice_months === null ? "" : String(value.notice_months),
          coversRent: toYesNo(value.penalty_covers_remaining_rent),
        },
      };
    }
    return { ...field, ...amountInput(value.estimated_cost), detail: { scope: value.scope ?? "" } };
  }
  if (typeof value === "boolean") return { ...field, input: value ? "포함" : "별도" };
  if (typeof value === "string") return { ...field, input: value };
  if (field.key === "raise") return { ...field, input: String(round(value * 100, 4)) };
  return { ...field, ...amountInput(value) };
}

/**
 * A16 조건을 입력 칸으로 바꾼다. 확인값이 있으면 확인한 칸으로, 없으면 추출값을 채운다.
 * 신뢰도가 낮아 추출값이 null 이면 빈칸이다.
 */
export function fieldsFromTerms(terms: readonly ContractTerm[]): ContractField[] {
  return FIELD_SPECS.map((spec) => {
    const term = terms.find((item) => item.term_key === spec.term);
    const confirmed = term?.confirmed_value ?? null;
    const value = confirmed ?? term?.extracted_value ?? null;
    const field = withValue(emptyField(spec), value);
    return {
      ...field,
      // 신뢰도가 높아도 근거에서 확인하지 못한 값은 서버가 비워 보낸다 (SCRUM-218)
      needsInput: value === null,
      conf: term?.confidence ?? 0,
      confUnknown: (term?.confidence ?? null) === null,
      src: term?.evidence_text ?? "",
      page: term?.page_no ?? null,
      ok: confirmed !== null,
    };
  });
}

export function hasFieldValue(field: ContractField): boolean {
  const { detail } = field;
  return [field.input, detail?.allowed, detail?.noticeMonths, detail?.coversRent, detail?.scope].some(
    (value) => (value ?? "").trim() !== "",
  );
}

/** "YYYY-MM-DD" 이고 달력에 있는 날이면 UTC 자정 시각, 아니면 null */
function parseDate(text: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const time = Date.parse(`${text}T00:00:00Z`);
  return Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== text ? null : time;
}

/** 달을 더한다. 그 달에 같은 날이 없으면 마지막 날이다 */
function addMonths(time: number, months: number): number {
  const date = new Date(time);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 시작일부터 종료일(그날 포함)까지의 기간. 날짜가 없거나 시작일이 종료일보다 빠르지 않으면 null */
export function contractPeriod(start: string, end: string): { months: number; days: number } | null {
  const from = parseDate(start);
  const last = parseDate(end);
  if (from === null || last === null || from >= last) return null;
  const until = last + DAY_MS;
  let months = 0;
  while (addMonths(from, months + 1) <= until) months += 1;
  return { months, days: Math.round((until - addMonths(from, months)) / DAY_MS) };
}

/** 날짜 칸에 적는 대로 YYYY-MM-DD 로 만든다. 숫자만 남겨 8자리까지 받는다 */
export function formatDateInput(raw: string): string {
  // 붙여 넣은 2027.1.5 처럼 구분자가 있고 자릿수가 모자란 날짜는 0 을 채운다
  const pasted = /^\s*(\d{4})[./]\s*(\d{1,2})[./]\s*(\d{1,2})\.?\s*$/.exec(raw);
  const digits = pasted
    ? `${pasted[1]}${pasted[2]?.padStart(2, "0")}${pasted[3]?.padStart(2, "0")}`
    : raw.replace(/\D/g, "").slice(0, 8);
  // 끝에 `-` 를 미리 붙이지 않아야 지우기가 막히지 않는다
  return [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6, 8)].filter(Boolean).join("-");
}

/**
 * 달력에 넘길 날짜. 다 친 올바른 `YYYY-MM-DD`만 그 날의 로컬 자정으로 바꾸고, 아니면 undefined(고른 날 없음)다.
 * 달력은 기기 시간대의 날짜를 쓰므로 UTC 로 만들면 하루가 밀릴 수 있다
 */
export function dateFromInput(input: string): Date | undefined {
  if (parseDate(input) === null) return undefined;
  const [year = 0, month = 1, day = 1] = input.split("-").map(Number);
  return new Date(year, month - 1, day);
}

/** 달력에서 고른 날짜를 숫자로 친 것과 같은 `YYYY-MM-DD`로 바꾼다 */
export function inputFromDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 시작일부터 `years` 년 계약의 종료일. 시작일이 날짜가 아니면 null */
export function endDateAfter(start: string, years: number): string | null {
  const from = parseDate(start);
  return from === null ? null : new Date(addMonths(from, years * 12) - DAY_MS).toISOString().slice(0, 10);
}

/** 계약 기간을 계산할 수 없는 이유. 아직 다 적지 않았으면 null */
export function periodProblem(start: string, end: string): string | null {
  if ([start, end].some((text) => text.length >= 10 && parseDate(text) === null)) return "날짜를 확인해 주세요.";
  const complete = parseDate(start) !== null && parseDate(end) !== null;
  return complete && !contractPeriod(start, end) ? "종료일은 시작일보다 뒤여야 해요." : null;
}

/** 12개월은 1년으로 보여 준다 (14개월 5일은 1년 2개월 5일) */
export function formatPeriod({ months, days }: { months: number; days: number }): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [years > 0 ? `${years}년` : null, rest > 0 ? `${rest}개월` : null, days > 0 ? `${days}일` : null];
  return parts.filter((part) => part !== null).join(" ") || "0일";
}

/** 입력한 금액을 원 단위 정수로. 비었으면 null, 형식·범위가 틀리면 undefined */
function parseAmount(field: ContractField, minimum = 0): number | null | undefined {
  const text = field.input.trim();
  if (text === "") return null;
  const krw = Number(text) * (field.unit === "원" ? 1 : 10_000);
  if (!Number.isFinite(krw) || Math.abs(krw - Math.round(krw)) > 1e-3) return undefined;
  const rounded = Math.round(krw);
  return rounded >= minimum && rounded <= MAX_AMOUNT ? rounded : undefined;
}

type Parsed = { value: NonNullable<TermValue> } | { error: string };

/** 값이 있는 칸을 A17 확인값으로 바꾼다 */
function parseField(field: ContractField): Parsed {
  const invalid = (reason: string): Parsed => ({ error: `${field.label}: ${reason}` });
  const text = field.input.trim();
  if (field.kind === "date") {
    return parseDate(text) === null ? invalid("날짜를 확인해 주세요.") : { value: text };
  }
  if (field.kind === "vat") {
    return text === "포함" || text === "별도" ? { value: text === "포함" } : invalid("포함인지 별도인지 골라 주세요.");
  }
  if (field.key === "raise") {
    const pct = Number(text);
    return Number.isFinite(pct) && pct >= 0 && pct <= 100
      ? { value: round(pct / 100, 6) }
      : invalid("0–100% 사이로 적어 주세요.");
  }
  const minimum = field.key === "rent" ? 1 : 0;
  const amount = parseAmount(field, minimum);
  if (amount === undefined) {
    return invalid(minimum ? "1원 이상 100억 원 이하로 적어 주세요." : "0원 이상 100억 원 이하로 적어 주세요.");
  }
  if (field.kind === "termination") {
    const noticeText = field.detail?.noticeMonths?.trim() ?? "";
    const notice = noticeText === "" ? null : Number(noticeText);
    if (notice !== null && !(Number.isInteger(notice) && notice >= 0 && notice <= MAX_NOTICE_MONTHS)) {
      return invalid(`통보 기간은 0–${MAX_NOTICE_MONTHS}개월로 적어 주세요.`);
    }
    return {
      value: {
        allowed: fromYesNo(field.detail?.allowed),
        penalty_amount: amount,
        notice_months: notice,
        penalty_covers_remaining_rent: fromYesNo(field.detail?.coversRent),
      },
    };
  }
  if (field.kind === "restoration") {
    const scope = field.detail?.scope?.trim() ?? "";
    if (scope.length > MAX_SCOPE_LENGTH) return invalid(`범위는 ${MAX_SCOPE_LENGTH}자까지 적어 주세요.`);
    return { value: { scope: scope || null, estimated_cost: amount } };
  }
  return amount === null ? invalid("값을 적어 주세요.") : { value: amount };
}

/** 확인 체크를 했고 값이 있는 칸만 확인한 것으로 본다 */
export const isConfirmed = (field: ContractField) => field.ok && hasFieldValue(field);

/** 조건 확인(S07)의 카드. 기획서의 조건 8개이고, 계약 기간 카드만 칸이 둘(시작일·종료일)이다 */
export function termCards(fields: readonly ContractField[]): ContractField[][] {
  const cards: ContractField[][] = [];
  for (const field of fields) {
    const last = cards.at(-1);
    if (field.kind === "date" && last?.[0]?.kind === "date") last.push(field);
    else cards.push([field]);
  }
  return cards;
}

/** 카드의 칸에 모두 값이 있어야 확인할 수 있다 */
const cardHasValue = (card: readonly ContractField[]) => card.every(hasFieldValue);

export function confirmAllCards(fields: readonly ContractField[]): ContractField[] {
  return termCards(fields).flatMap((card) => {
    const ok = cardHasValue(card);
    return card.map((field) => ({ ...field, ok }));
  });
}

/** 진행 카운트. 값이 없는 카드는 확인할 것이 없어 분모에 넣지 않고 따로 센다 */
export function confirmationProgress(fields: readonly ContractField[]) {
  const cards = termCards(fields);
  const filled = cards.filter(cardHasValue);
  return {
    total: filled.length,
    confirmed: filled.filter((card) => card.every(isConfirmed)).length,
    empty: cards.length - filled.length,
  };
}

/** 손익 계산(A18)에 쓰지 않는 세부 조건 중 값이 있는 것. 화면은 입력 칸을 접고 이 줄로 보여 준다 */
export function detailSummary({ kind, detail }: ContractField): string | null {
  const scope = detail?.scope?.trim();
  if (kind === "restoration") return scope ? `범위: ${scope}` : null;
  if (kind !== "termination") return null;
  const notice = detail?.noticeMonths?.trim();
  const parts = [
    detail?.allowed === "yes" ? "중도해지 가능" : detail?.allowed === "no" ? "중도해지 불가" : null,
    notice ? `${notice}개월 전 통보` : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * "확인한 조건 반영하기"의 A17 본문. 확인하지 않은 칸은 null(확인 취소)로 보낸다.
 * 서버가 422 로 거절할 값이면 보내지 않고 사유를 돌려준다. 예시 계약서도 같은 검사를 한다.
 */
export function buildTermsRequest(
  fields: readonly ContractField[],
): { body: TermsUpdateRequest; error: null; field: null } | { body: null; error: string; field: string | null } {
  /** field: 고쳐야 할 칸의 키. 화면이 그 칸으로 스크롤한다 */
  const fail = (error: string, field: string | null) => ({ body: null, error, field });
  const missing = REQUIRED_FIELD_KEYS.find((key) => {
    const field = fields.find((item) => item.key === key);
    return !field || !isConfirmed(field);
  });
  if (missing !== undefined) {
    return fail("월세와 계약 기간(시작일·종료일)은 값을 채워 주세요.", missing);
  }
  const terms: TermsUpdateRequest["terms"] = [];
  for (const spec of FIELD_SPECS) {
    const field = fields.find((item) => item.key === spec.key);
    if (!field) continue;
    if (!isConfirmed(field)) {
      terms.push({ term_key: spec.term, confirmed_value: null });
      continue;
    }
    const parsed = parseField(field);
    if ("error" in parsed) return fail(parsed.error, field.key);
    terms.push({ term_key: spec.term, confirmed_value: parsed.value });
  }
  const dateOf = (key: string) => fields.find((field) => field.key === key)?.input.trim() ?? "";
  if (dateOf("start") >= dateOf("end")) return fail("계약 종료일은 시작일보다 뒤여야 해요.", "end");
  return { body: { terms, complete: true }, error: null, field: null };
}

/**
 * 저장(반영)하기를 눌렀을 때 넘길 조건 (SCRUM-312). 항목마다 체크하지 않고 값이 있는 항목을 모두 확인한 것으로 본다.
 * A17 이 거절할 값(빈 필수 칸, 틀린 기간 등)이면 넘기지 않고 사유와 고칠 칸을 돌려준다. 화면은 팝업 전에 그 칸으로 데려간다
 */
export function termsToSave(
  fields: readonly ContractField[],
): { confirmed: ContractField[]; error: null; field: null } | { confirmed: null; error: string; field: string | null } {
  const confirmed = confirmAllCards(fields);
  const { error, field } = buildTermsRequest(confirmed);
  return error === null ? { confirmed, error: null, field: null } : { confirmed: null, error, field };
}

/**
 * 손익에 반영할 계약 조건. 확인한 칸만 넣고 금액은 만원 단위 숫자다.
 * 계약 기간(`term`, 개월)은 확인한 시작일·종료일로 계산한다.
 */
export function appliedFromFields(fields: readonly ContractField[]): AppliedContract {
  const applied: AppliedContract = {};
  for (const field of fields) {
    if (!isConfirmed(field)) continue;
    const text = field.input.trim();
    if (text !== "") {
      const number = Math.max(0, Number(text));
      applied[field.key] = field.numeric ? (field.unit === "원" ? number / 10_000 : number) : text;
    }
    const { detail } = field;
    if (detail?.allowed) applied.penaltyAllowed = detail.allowed;
    if (detail?.noticeMonths?.trim()) applied.noticeMonths = Number(detail.noticeMonths);
    if (detail?.coversRent) applied.penaltyCovers = detail.coversRent;
    if (detail?.scope?.trim()) applied.restoreScope = detail.scope.trim();
  }
  const period =
    typeof applied.start === "string" && typeof applied.end === "string"
      ? contractPeriod(applied.start, applied.end)
      : null;
  if (period) applied.term = period.months;
  return applied;
}

/**
 * 위약금과 남은 월세를 겹치는 부담으로 볼지. 확인한 값(포함·별도)이 진단 입력(`fallback`)보다 앞선다.
 * 예전 분석기록은 위약금이 글자라 "잔여"면 겹친다고 본다.
 */
export function penaltyOverlap(applied: AppliedContract, fallback: boolean): boolean {
  if (applied.penaltyCovers !== undefined) return applied.penaltyCovers === "yes";
  return (typeof applied.penalty === "string" && applied.penalty.includes("잔여")) || fallback;
}

/** 비교표의 위약금 한 줄. 확인한 것이 없으면 undefined */
export function penaltySummary(applied: AppliedContract): string | undefined {
  const parts = [
    applied.penaltyAllowed === "yes" ? "중도해지 가능" : applied.penaltyAllowed === "no" ? "중도해지 불가" : null,
    typeof applied.penalty === "number" ? formatManAmount(applied.penalty) : (applied.penalty ?? null),
    applied.noticeMonths !== undefined ? `${applied.noticeMonths}개월 전 통보` : null,
    applied.penaltyCovers === "yes" ? "남은 월세 포함" : applied.penaltyCovers === "no" ? "남은 월세 별도" : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/**
 * 계약 기간(개월) 한 칸과 글자 위약금을 쓰던 예전 분석기록을 지금 칸 구성으로 바꾼다.
 * 날짜는 알 수 없어 비워 두고, 모양이 바뀐 칸은 다시 확인받는다.
 */
export function upgradeContractFields(fields: readonly ContractField[]): ContractField[] {
  return fields.flatMap((field) => {
    if (field.key === "term") {
      return FIELD_SPECS.filter((spec) => spec.kind === "date").map((spec) => ({
        ...emptyField(spec),
        conf: field.conf,
        src: field.src,
      }));
    }
    const spec = FIELD_SPECS.find((item) => item.key === field.key);
    if (!spec?.kind || field.kind) return [field];
    if (spec.kind === "termination") {
      const coversRent: YesNo = field.input.includes("잔여") ? "yes" : "";
      return [{ ...emptyField(spec), conf: field.conf, src: field.src, detail: { coversRent } }];
    }
    return [{ ...field, kind: spec.kind }];
  });
}

/** 계약 화면 상단에 보여 줄 연결 진단 */
export type ContractDiagnosisContext =
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "unavailable" }
  | {
      kind: "ready";
      address: string;
      categoryId: string;
      monthlyRentKrw: number;
      rentVatIncluded: boolean;
    };

export function diagnosisHeadline(context: ContractDiagnosisContext): string {
  switch (context.kind) {
    case "none":
      return "진단 연결 없음";
    case "loading":
      return "연결한 진단을 불러오는 중이에요";
    case "unavailable":
      return "연결한 진단 정보를 불러오지 못했어요";
    case "ready":
      return `${context.address} · ${categoryLabel(context.categoryId)} · 입력 월세 ${formatMan(
        context.monthlyRentKrw,
      )} (부가세 ${context.rentVatIncluded ? "포함" : "별도"})`;
  }
}
