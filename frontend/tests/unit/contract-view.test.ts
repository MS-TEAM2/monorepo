import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ContractView } from "@/components/screens/contract-view";
import { appliedFromFields } from "@/lib/contract-terms";
import type { ContractDraft } from "@/lib/contract-upload";
import { CATEGORIES, createContractFields, INITIAL_FORM, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import type { CostParams } from "@/lib/mock/startup/types";

const COSTS: CostParams = {
  rentKrw: 2_500_000,
  maintenanceKrw: 300_000,
  rentVatSeparate: false,
  laborKrw: 3_000_000,
  otherFixedKrw: 1_200_000,
  variableCostRatePct: 40,
  expectedSalesKrw: 16_500_000,
  keyMoneyKrw: 30_000_000,
  facilityCostKrw: 45_000_000,
  annualEscalationPct: 5,
  exitMonth: 12,
  remainingObligationMonths: 12,
  penaltyKrw: 5_000_000,
  restorationKrw: 10_000_000,
  penaltyOverlapsRent: false,
};

/** 예시 계약서를 모두 확인해 반영한 결과 화면 */
function renderResult(draft: ContractDraft | null, endDate = "2028-12-31") {
  const [neighborhood] = NEIGHBORHOODS;
  const [category] = CATEGORIES;
  if (!neighborhood || !category) throw new Error("예시 동·업종이 없다");
  const fields = createContractFields().map((field) => ({
    ...field,
    ok: true,
    input: field.key === "end" ? endDate : field.input,
  }));
  return renderToStaticMarkup(
    createElement(ContractView, {
      neighborhood,
      category,
      formState: INITIAL_FORM,
      buildCostParams: () => COSTS,
      contractStage: "result",
      setContractStage: vi.fn(),
      contractFields: fields,
      setContractFields: vi.fn(),
      contractDraft: draft,
      setContractDraft: vi.fn(),
      appliedContract: appliedFromFields(fields),
      setAppliedContract: vi.fn(),
      onGoReport: vi.fn(),
      onGoPolicy: vi.fn(),
      onGoGuide: vi.fn(),
    }),
  ).replaceAll("<!-- -->", "");
}

/** 비교표에서 `계약 기간` 줄만 잘라 낸다 */
const periodRow = (html: string) => html.slice(html.indexOf(">계약 기간<"), html.indexOf(">중도해지 위약금<"));

const NO_LINK: ContractDraft = { files: [], diagnosisId: null, contractId: null };

describe("S08 예시 결과 화면", () => {
  it("연결이 없으면 화면의 선택값 대신 연결 없음을 상단에 보여 준다", () => {
    const html = renderResult(NO_LINK);

    expect(html).toContain("진단 연결 없음");
    expect(html).not.toContain("진단 기준</p>");
    expect(html).toContain("지금 화면의 입력값");
  });

  it("분석기록에서 열면 그렇게 알린다", () => {
    expect(renderResult(null)).toContain("분석기록에서 다시 연 결과예요");
  });

  it("계약 기간은 개월 수가 같으면 같음으로 비교한다", () => {
    const row = periodRow(renderResult(NO_LINK));

    expect(row).toContain("24개월 (2027-01-01 ~ 2028-12-31)");
    expect(row).toContain("같음");
  });

  it.each(["2027-12-31", "2029-01-15"])("종료일이 %s 이면 다름으로 비교한다", (endDate) => {
    expect(periodRow(renderResult(NO_LINK, endDate))).toContain("다름");
  });
});
