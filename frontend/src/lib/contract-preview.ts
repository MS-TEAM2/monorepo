/**
 * S07 계약서 원본 미리보기 (Notion 계약서 기획 R10). 파일은 브라우저 메모리에만 두고 저장·전송하지 않는다.
 */

import type { ContractApplication } from "@/lib/api/contracts";
import type { components } from "@/lib/api/schema";
import { appliedFromFields } from "@/lib/contract-terms";
import { planApplication, type ConfirmedTerms } from "@/lib/mock/contract-apply";
import { SAMPLE_DIAGNOSIS_DETAIL } from "@/lib/mock/diagnoses";
import { createContractFields } from "@/lib/mock/startup/data";
import type { AppliedContract } from "@/lib/mock/startup/types";

type ContractTermKey = components["schemas"]["ContractTerm"]["term_key"];
type ConfirmedTermValue = NonNullable<components["schemas"]["ContractTerm"]["confirmed_value"]>;

export type PreviewKind = "image" | "pdf" | "unsupported";

/** PDF 는 브라우저에 내장 보기가 있을 때만 그린다. 안드로이드 웹뷰에는 없다 */
export function previewKind(type: string, pdfViewerEnabled: boolean): PreviewKind {
  if (type === "image/jpeg" || type === "image/png") return "image";
  return type === "application/pdf" && pdfViewerEnabled ? "pdf" : "unsupported";
}

/** 예시 계약서 본문. 조건의 근거 문장을 차례로 놓고 같은 문장은 한 번만 쓴다 */
export function exampleContractLines(fields: readonly { src: string }[]): string[] {
  return [...new Set(fields.map((field) => field.src).filter((src) => src !== ""))];
}

/**
 * 결과 미리보기에 넣는 예시 계약 조건. 예시 계약서 칸은 처음에 모두 확인 전(ok: false)이라 그대로면 빈 조건이 되어
 * 진단과의 차이·손익 변화가 하나도 보이지 않는다. 미리보기는 사용자가 확인을 마친 모습이므로 값이 있는 칸을 확인한 것으로 본다
 */
export function previewAppliedContract(): AppliedContract {
  return appliedFromFields(createContractFields().map((field) => ({ ...field, ok: true })));
}

/**
 * 계약서 탭 결과 미리보기의 반영 결과(A18 모양). 실제 결과 화면(S08)과 같은 부품에 넣어 똑같이 보여 준다.
 * 진단은 예시 진단(SAMPLE_DIAGNOSIS_DETAIL)이고, 계약 조건은 예시 계약서에서 확인한 값(previewAppliedContract)이다.
 * 계산은 예시 응답과 같은 planApplication 을 쓰고 서버는 부르지 않는다. 종료 조건은 서버 첫 계산과 같은 12개월·12개월이다.
 * 값이 계산할 수 없는 범위면(인상률 100% 이상 등) null 이다.
 */
export function previewApplication(applied: AppliedContract): ContractApplication | null {
  try {
    return {
      ...planApplication(SAMPLE_DIAGNOSIS_DETAIL.costs, previewConfirmedTerms(applied), PREVIEW_EXIT),
      simulation_id: "00000000-0000-4000-8000-0000000000a9",
      created_at: "2026-11-30T00:00:00Z",
    };
  } catch {
    return null;
  }
}

/** 미리보기의 종료 조건. 실제 결과 화면의 첫 계산과 같다 */
export const PREVIEW_EXIT = { month: 12, obligation_months: 12 } as const;

/** 미리보기에 쓰는 예시 진단 한 줄. 예: `마포구 서교동 · 한식 · 월세 250만원` */
export const PREVIEW_DIAGNOSIS = {
  place: `${SAMPLE_DIAGNOSIS_DETAIL.gu_name} ${SAMPLE_DIAGNOSIS_DETAIL.dong_name}`,
  categoryId: SAMPLE_DIAGNOSIS_DETAIL.category_id,
  rentMan: SAMPLE_DIAGNOSIS_DETAIL.costs.monthly_rent / 10_000,
};

const won = (man: string | number | undefined) =>
  typeof man === "number"
    ? Math.round(man * 10_000)
    : typeof man === "string" && man.trim() !== ""
      ? Math.round(Number(man) * 10_000)
      : undefined;

/** 화면에서 확인한 조건(만원·글자)을 A17 확인값(원·숫자·객체)으로 바꾼다. 확인하지 않은 조건은 넣지 않는다 */
export function previewConfirmedTerms(applied: AppliedContract): ConfirmedTerms {
  const terms = new Map<ContractTermKey, ConfirmedTermValue>();
  const deposit = won(applied.deposit);
  const rent = won(applied.rent);
  const management = won(applied.mgmt);
  if (deposit !== undefined) terms.set("deposit", deposit);
  if (rent !== undefined) terms.set("monthly_rent", rent);
  if (management !== undefined) terms.set("management_fee", management);
  if (typeof applied.vat === "string" && applied.vat.trim() !== "") {
    terms.set("rent_vat_included", !applied.vat.includes("별도"));
  }
  if (typeof applied.start === "string") terms.set("start_date", applied.start);
  if (typeof applied.end === "string") terms.set("end_date", applied.end);
  if (applied.raise !== undefined && String(applied.raise).trim() !== "") {
    terms.set("annual_increase_rate", Number(applied.raise) / 100);
  }
  if (applied.penaltyAllowed !== undefined || applied.penalty !== undefined || applied.penaltyCovers !== undefined) {
    terms.set("early_termination", {
      allowed: applied.penaltyAllowed === "yes" ? true : applied.penaltyAllowed === "no" ? false : null,
      penalty_amount: typeof applied.penalty === "number" ? Math.round(applied.penalty * 10_000) : null,
      notice_months: typeof applied.noticeMonths === "number" ? applied.noticeMonths : null,
      penalty_covers_remaining_rent:
        applied.penaltyCovers === "yes" ? true : applied.penaltyCovers === "no" ? false : null,
    });
  }
  const restoration = won(applied.restore);
  if (restoration !== undefined || applied.restoreScope !== undefined) {
    terms.set("restoration", {
      scope: typeof applied.restoreScope === "string" ? applied.restoreScope : null,
      estimated_cost: restoration ?? null,
    });
  }
  return terms;
}
