import { describe, expect, it } from "vitest";

import {
  manToWon,
  pctToRate,
  rateToPct,
  toDiagnosisCostsInput,
  toDiagnosisFormState,
  validateCostForm,
  wonToMan,
} from "@/lib/diagnosis-costs";
import { INITIAL_FORM } from "@/lib/mock/startup/data";
import type { FormState } from "@/lib/mock/startup/types";

/** 기획서 7번 예시: 월세 250만, 관리비 30만, 인건비 300만, 기타 120만, 변동비율 40% */
const SPEC_EXAMPLE: FormState = {
  ...INITIAL_FORM,
  areaM2: "",
  depositMan: "",
  rentMan: "250",
  maintenanceMan: "30",
  rentVatSeparate: true,
  laborMan: "300",
  otherFixedMan: "120",
  variableCostRate: "40",
  expectedSalesMan: "",
  keyMoneyMan: "",
  facilityCostMan: "",
};

const form = (patch: Partial<FormState>): FormState => ({ ...SPEC_EXAMPLE, ...patch });

describe("validateCostForm", () => {
  it("기획서 예시 입력은 오류가 없다", () => {
    expect(validateCostForm(SPEC_EXAMPLE)).toEqual({});
  });

  it("월세·인건비·기타 고정비·변동비율이 비면 필수 오류다 (S04)", () => {
    const errors = validateCostForm(form({ rentMan: "", laborMan: "", otherFixedMan: "", variableCostRate: "" }));
    expect(Object.keys(errors).sort()).toEqual(["laborMan", "otherFixedMan", "rentMan", "variableCostRate"]);
  });

  it("필수 금액(월세·인건비·기타 고정비)은 0원이면 오류다", () => {
    const errors = validateCostForm(form({ rentMan: "0", laborMan: "0", otherFixedMan: "0" }));
    expect(Object.keys(errors).sort()).toEqual(["laborMan", "otherFixedMan", "rentMan"]);
    expect(validateCostForm(form({ rentMan: "0.0001", laborMan: "0.0001", otherFixedMan: "0.0001" }))).toEqual({});
  });

  it("선택 금액(보증금·관리비 등)은 0원이어도 된다", () => {
    expect(validateCostForm(form({ depositMan: "0", maintenanceMan: "0", keyMoneyMan: "0" }))).toEqual({});
  });

  it("변동비율은 0–95%다", () => {
    expect(validateCostForm(form({ variableCostRate: "0" })).variableCostRate).toBeUndefined();
    expect(validateCostForm(form({ variableCostRate: "95" })).variableCostRate).toBeUndefined();
    expect(validateCostForm(form({ variableCostRate: "95.1" })).variableCostRate).toBeDefined();
  });

  it("면적은 비워도 되고, 적으면 1–1,000㎡다", () => {
    expect(validateCostForm(form({ areaM2: "" })).areaM2).toBeUndefined();
    expect(validateCostForm(form({ areaM2: "1" })).areaM2).toBeUndefined();
    expect(validateCostForm(form({ areaM2: "1000" })).areaM2).toBeUndefined();
    expect(validateCostForm(form({ areaM2: "0" })).areaM2).toBeDefined();
    expect(validateCostForm(form({ areaM2: "1001" })).areaM2).toBeDefined();
  });

  it("금액은 100억 원을 넘을 수 없다", () => {
    expect(validateCostForm(form({ keyMoneyMan: "1000000" })).keyMoneyMan).toBeUndefined();
    expect(validateCostForm(form({ keyMoneyMan: "1000000.01" })).keyMoneyMan).toBeDefined();
  });

  it("숫자가 아니면 오류다", () => {
    expect(validateCostForm(form({ depositMan: "." })).depositMan).toBeDefined();
  });
});

describe("toDiagnosisCostsInput", () => {
  it("만원은 원 정수로, %는 0–1 소수로 보낸다 (R2)", () => {
    expect(toDiagnosisCostsInput(SPEC_EXAMPLE)).toEqual({
      deposit: 0,
      monthly_rent: 2_500_000,
      rent_vat_included: false,
      management_fee: 300_000,
      labor_cost: 3_000_000,
      other_fixed_cost: 1_200_000,
      variable_cost_rate: 0.4,
      expected_monthly_sales: null,
      key_money: 0,
      facility_cost: 0,
    });
  });

  it("부가세 별도를 끄면 부가세 포함 금액으로 보낸다", () => {
    expect(toDiagnosisCostsInput(form({ rentVatSeparate: false })).rent_vat_included).toBe(true);
  });

  it("예상 월매출을 적으면 원으로, 비우면 null 로 보낸다 (R5)", () => {
    expect(toDiagnosisCostsInput(form({ expectedSalesMan: "1650" })).expected_monthly_sales).toBe(16_500_000);
    expect(toDiagnosisCostsInput(form({ expectedSalesMan: " " })).expected_monthly_sales).toBeNull();
  });

  it("소수 만원과 소수 %도 원 정수·넷째 자리로 맞춘다", () => {
    expect(manToWon("12.345")).toBe(123_450);
    expect(manToWon("0.00004")).toBe(0);
    expect(Number.isInteger(manToWon("0.1"))).toBe(true);
    expect(pctToRate("33.333")).toBe(0.3333);
  });
});

describe("toDiagnosisFormState (A11 → 화면 입력)", () => {
  const costs = {
    deposit: 30_000_000,
    monthly_rent: 2_125_000,
    rent_vat_included: false,
    management_fee: 0,
    labor_cost: 3_000_000,
    other_fixed_cost: 1_200_000,
    variable_cost_rate: 0.3333,
    expected_monthly_sales: 16_500_000,
    key_money: 0,
    facility_cost: 123_450,
  };

  it("원은 만원으로, 0–1 소수는 % 로 바꾼다", () => {
    expect(wonToMan(123_450)).toBe("12.345");
    expect(rateToPct(0.3333)).toBe("33.33");
    expect(rateToPct(0.57)).toBe("57");
    expect(toDiagnosisFormState({ area_sqm: 33.5, costs })).toMatchObject({
      areaM2: "33.5",
      depositMan: "3000",
      rentMan: "212.5",
      maintenanceMan: "0",
      variableCostRate: "33.33",
      expectedSalesMan: "1650",
      facilityCostMan: "12.345",
    });
  });

  it("rent_vat_included 가 false 면 부가세 별도를 켠다", () => {
    expect(toDiagnosisFormState({ area_sqm: null, costs }).rentVatSeparate).toBe(true);
    expect(toDiagnosisFormState({ area_sqm: null, costs: { ...costs, rent_vat_included: true } }).rentVatSeparate).toBe(
      false,
    );
  });

  it("면적과 예상 월매출이 null 이면 빈 칸이다", () => {
    const converted = toDiagnosisFormState({ area_sqm: null, costs: { ...costs, expected_monthly_sales: null } });
    expect(converted.areaM2).toBe("");
    expect(converted.expectedSalesMan).toBe("");
  });

  it("다시 요청으로 바꾸면 저장한 비용과 같다", () => {
    expect(toDiagnosisCostsInput(toDiagnosisFormState({ area_sqm: 33, costs }))).toEqual(costs);
  });

  it("응답에 없는 중도 종료 조건은 기본값이다", () => {
    const converted = toDiagnosisFormState({ area_sqm: 33, costs });
    expect(converted).toMatchObject({
      annualEscalationPct: INITIAL_FORM.annualEscalationPct,
      exitMonth: INITIAL_FORM.exitMonth,
      penaltyMan: INITIAL_FORM.penaltyMan,
      restorationMan: INITIAL_FORM.restorationMan,
    });
  });
});
