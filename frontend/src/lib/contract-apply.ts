/**
 * S08 계약 반영 결과의 입력 검사와 표시 값 (SCRUM-153, API 명세서 A16·A18).
 * 계산은 서버가 한다. 화면은 만원으로 받고 API 는 원 단위 정수를 쓴다.
 */

import type { ContractApplication, ContractApplyRequest, ContractDetail } from "@/lib/api/contracts";
import type { components } from "@/lib/api/schema";
import { contractPeriod, formatPeriod, termLabel, type TermsUpdateRequest } from "@/lib/contract-terms";
import { NOT_ENTERED, type SummaryGroup } from "@/lib/diagnosis-summary";
import { formatManAmount } from "@/lib/mock/startup/calc";
import type { YesNo } from "@/lib/mock/startup/types";

export type ContractTermChange = components["schemas"]["ContractTermChange"];
type TermChangeValue = ContractTermChange["before"];

export const MAX_EXIT_MONTH = 120;
const MAX_AMOUNT = 10_000_000_000;
const WON_PER_MAN = 10_000;

/** 종료 조건 입력 칸. 금액은 만원 단위 글자이고, 빈칸은 직접 입력하지 않은 것이다 */
export type ExitForm = {
  month: string;
  obligationMonths: string;
  restoration: string;
  penalty: string;
  coversRent: YesNo;
};

export type ExitFormErrors = Partial<Record<keyof ExitForm, string>>;

export const EMPTY_EXIT_FORM: ExitForm = {
  month: "",
  obligationMonths: "",
  restoration: "",
  penalty: "",
  coversRent: "",
};

const toManInput = (krw: number | null) => (krw === null ? "" : String(krw / WON_PER_MAN));

/** 지난 계산의 `exit`(직접 입력한 값)로 칸을 다시 채운다 */
export function exitFormFrom(exit: ContractApplication["exit"]): ExitForm {
  const covers = exit.penalty_covers_remaining_rent;
  return {
    month: String(exit.month),
    obligationMonths: String(exit.obligation_months),
    restoration: toManInput(exit.restoration_cost),
    penalty: toManInput(exit.penalty_amount),
    coversRent: covers === null ? "" : covers ? "yes" : "no",
  };
}

function parseMonths(text: string, minimum: number): number | undefined {
  const value = Number(text.trim());
  return text.trim() !== "" && Number.isInteger(value) && value >= minimum && value <= MAX_EXIT_MONTH
    ? value
    : undefined;
}

/** 비었으면 null(계약값 사용), 형식·범위가 틀리면 undefined */
function parseMan(text: string): number | null | undefined {
  if (text.trim() === "") return null;
  const krw = Number(text) * WON_PER_MAN;
  if (!Number.isFinite(krw) || Math.abs(krw - Math.round(krw)) > 1e-3) return undefined;
  const rounded = Math.round(krw);
  return rounded >= 0 && rounded <= MAX_AMOUNT ? rounded : undefined;
}

/** A18 본문. 서버가 422 로 거절할 값이면 보내지 않고 칸별 사유를 돌려준다 */
export function buildApplyRequest(
  form: ExitForm,
): { body: ContractApplyRequest; errors: null } | { body: null; errors: ExitFormErrors } {
  const month = parseMonths(form.month, 1);
  const obligation = parseMonths(form.obligationMonths, 0);
  const restoration = parseMan(form.restoration);
  const penalty = parseMan(form.penalty);
  if (month === undefined || obligation === undefined || restoration === undefined || penalty === undefined) {
    const amountError = "0원 이상 100억 원 이하로 적어 주세요.";
    const errors: ExitFormErrors = {};
    if (month === undefined) errors.month = `1–${MAX_EXIT_MONTH}개월 사이의 정수로 적어 주세요.`;
    if (obligation === undefined) errors.obligationMonths = `0–${MAX_EXIT_MONTH}개월 사이의 정수로 적어 주세요.`;
    if (restoration === undefined) errors.restoration = amountError;
    if (penalty === undefined) errors.penalty = amountError;
    return { body: null, errors };
  }
  return {
    body: {
      exit: {
        month,
        obligation_months: obligation,
        restoration_cost: restoration,
        penalty_amount: penalty,
        penalty_covers_remaining_rent: form.coversRent === "" ? null : form.coversRent === "yes",
      },
    },
    errors: null,
  };
}

/** S08 이 보여 줄 화면. 연결이 풀린 계약은 지난 반영 결과가 남아 있어도 비교를 보여 주지 않는다 */
export type ResultStage = "processing" | "failed" | "needs_review" | "unlinked" | "comparable";

export function resultStage(detail: Pick<ContractDetail, "status" | "diagnosis_id">): ResultStage {
  if (detail.status !== "confirmed") return detail.status;
  return detail.diagnosis_id === null ? "unlinked" : "comparable";
}

/** 만원으로 딱 떨어지지 않는 금액은 반올림하지 않고 원 단위로 쓴다 */
export function formatAmount(krw: number): string {
  return krw % WON_PER_MAN === 0 ? formatManAmount(krw / WON_PER_MAN) : `${krw.toLocaleString("ko-KR")}원`;
}

const percent = (rate: number) => Math.round(rate * 1_000_000) / 10_000;

/** 조건 확인(S07)에서 고르지 않은 칩. 저장(A17)하면 null 이다 (SCRUM-326) */
export const UNKNOWN_LABEL = "모름";

/** `showUnknown` 이면 중도해지의 고르지 않은 칩(null)을 빼지 않고 '모름'으로 쓴다(저장 전 최종 확인) */
function formatTermValue(
  key: ContractTermChange["term_key"],
  value: NonNullable<TermChangeValue>,
  showUnknown = false,
): string {
  if (typeof value === "boolean") return value ? "월세에 포함" : "월세와 별도";
  if (typeof value === "string") return value;
  if (typeof value === "number") return key === "annual_increase_rate" ? `${percent(value)}%` : formatAmount(value);
  const parts =
    "allowed" in value
      ? [
          value.allowed === null
            ? showUnknown
              ? `중도해지 ${UNKNOWN_LABEL}`
              : null
            : value.allowed
              ? "중도해지 가능"
              : "중도해지 불가",
          value.penalty_amount === null ? null : `위약금 ${formatAmount(value.penalty_amount)}`,
          value.notice_months === null ? null : `${value.notice_months}개월 전 통보`,
          value.penalty_covers_remaining_rent === null
            ? showUnknown
              ? `남은 월세 포함 ${UNKNOWN_LABEL}`
              : null
            : value.penalty_covers_remaining_rent
              ? "남은 월세 포함"
              : "남은 월세 별도",
        ]
      : [value.estimated_cost === null ? null : `비용 ${formatAmount(value.estimated_cost)}`, value.scope];
  return parts.filter(Boolean).join(" · ") || "세부 내용 없음";
}

export type TermChangeRow = {
  key: ContractTermChange["term_key"];
  label: string;
  before: string;
  after: string;
  affectsProfit: boolean;
};

export function termChangeRows(changes: readonly ContractTermChange[]): TermChangeRow[] {
  return changes.map(({ term_key, before, after, affects_profit }) => ({
    key: term_key,
    label: termLabel(term_key),
    before: before === null ? "진단 입력 없음" : formatTermValue(term_key, before),
    after: after === null ? "확인 안 함" : formatTermValue(term_key, after),
    affectsProfit: affects_profit,
  }));
}

/** S08 연결 전 화면에 보여 줄 확인한 조건. 확인하지 않은 조건은 넣지 않는다 */
export function confirmedTermRows(terms: ContractDetail["terms"]) {
  return terms.flatMap(({ term_key, confirmed_value }) =>
    confirmed_value === null
      ? []
      : [{ key: term_key, label: termLabel(term_key), value: formatTermValue(term_key, confirmed_value) }],
  );
}

type TermKey = ContractTermChange["term_key"];

/** 저장 전 최종 확인 팝업의 묶음. 창업진단 입력값 요약(SCRUM-247)과 같은 모양으로 보여 준다 */
const CONFIRM_GROUPS: readonly { title: string; keys: readonly TermKey[] }[] = [
  { title: "필수 조건", keys: ["monthly_rent", "start_date"] },
  { title: "비용", keys: ["deposit", "management_fee", "rent_vat_included", "annual_increase_rate"] },
  { title: "해지·원상복구", keys: ["early_termination", "restoration"] },
];

/** 칩으로만 고르는 조건. 고르지 않았으면 입력 안 함이 아니라 모름이다 */
const CHIP_KEYS: ReadonlySet<TermKey> = new Set(["rent_vat_included"]);

/**
 * 저장(A17)하기 직전 최종 확인에 보여 줄 값 (SCRUM-312). A17 본문 그대로 만들어, 저장되는 값과 보이는 값이 같다.
 * 값이 없어 저장하지 않는 항목은 `입력 안 함`으로 보여 준다. 다만 칩으로 고르는 월세 부가세와 중도해지의 고르지 않은 칩은
 * `모름`이다(SCRUM-326). 계약 기간은 시작일·종료일과 계산한 기간을 한 줄로 쓴다
 */
export function termsConfirmSummary(terms: TermsUpdateRequest["terms"]): SummaryGroup[] {
  const valueOf = (key: TermKey) => terms.find((term) => term.term_key === key)?.confirmed_value ?? null;
  const row = (key: TermKey) => {
    if (key === "start_date") {
      const start = valueOf("start_date");
      const end = valueOf("end_date");
      if (typeof start !== "string" || typeof end !== "string") return { label: "계약 기간", value: NOT_ENTERED };
      const period = contractPeriod(start, end);
      // 좁은 화면에서 날짜 가운데가 줄바꿈되지 않게 끊기지 않는 하이픈(U+2011)으로 쓴다. 줄은 `~` 뒤에서만 바뀐다
      const day = (date: string) => date.replaceAll("-", "\u2011");
      return { label: "계약 기간", value: `${day(start)} ~ ${day(end)}${period ? ` (${formatPeriod(period)})` : ""}` };
    }
    const value = valueOf(key);
    if (value === null) return { label: termLabel(key), value: CHIP_KEYS.has(key) ? UNKNOWN_LABEL : NOT_ENTERED };
    return { label: termLabel(key), value: formatTermValue(key, value, true) };
  };
  return CONFIRM_GROUPS.map(({ title, keys }) => ({ title, rows: keys.map(row) }));
}

export type ProfitRow = { label: string; before: number; after: number; lowerIsBetter: boolean };

/** 손익분기 → 월손익 → 예상 손실. 예상 월매출이 없어 서버가 비운 값은 줄을 만들지 않는다 */
export function profitRows({ before, after, exit }: ContractApplication): ProfitRow[] {
  const rows = [
    {
      label: "손익분기 매출",
      before: before.break_even_sales,
      after: after.break_even_sales,
      lowerIsBetter: true,
    },
    { label: "예상 월손익", before: before.monthly_profit, after: after.monthly_profit, lowerIsBetter: false },
    {
      label: `${exit.month}개월 차에 그만두면 예상 손실`,
      before: before.estimated_loss,
      after: after.estimated_loss,
      lowerIsBetter: true,
    },
  ];
  return rows.flatMap((row) =>
    row.before === null || row.after === null ? [] : [{ ...row, before: row.before, after: row.after }],
  );
}
