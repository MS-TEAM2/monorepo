import { describe, expect, it } from "vitest";

import {
  PREVIEW_EXIT,
  previewApplication,
  previewAppliedContract,
  previewConfirmedTerms,
} from "@/lib/contract-preview";

/** 계약서 탭 결과 미리보기: 예시 진단 × 예시 계약서의 반영 결과 (실제 결과 화면과 같은 부품에 넣는다) */

describe("previewConfirmedTerms", () => {
  it("만원·% 글자를 원·소수 확인값으로 바꾼다", () => {
    const terms = previewConfirmedTerms({ deposit: 5000, rent: 300, vat: "별도", raise: 5 });

    expect(terms.get("deposit")).toBe(50_000_000);
    expect(terms.get("monthly_rent")).toBe(3_000_000);
    expect(terms.get("rent_vat_included")).toBe(false);
    expect(terms.get("annual_increase_rate")).toBe(0.05);
  });

  it("중도해지·원상복구는 A17 객체 모양으로 바꾼다", () => {
    const terms = previewConfirmedTerms({ penaltyAllowed: "yes", penalty: 1000, penaltyCovers: "no", restore: 500 });

    expect(terms.get("early_termination")).toEqual({
      allowed: true,
      penalty_amount: 10_000_000,
      notice_months: null,
      penalty_covers_remaining_rent: false,
    });
    expect(terms.get("restoration")).toEqual({ scope: null, estimated_cost: 5_000_000 });
  });

  it("확인하지 않은 조건은 넣지 않는다", () => {
    expect(previewConfirmedTerms({}).size).toBe(0);
  });
});

describe("previewApplication", () => {
  it("화면이 넣는 예시 계약 조건은 비어 있지 않다(예시 칸이 확인 전이어도 값이 있는 칸은 넣는다)", () => {
    const applied = previewAppliedContract();

    expect(applied.rent).toBe(300);
    expect(applied.deposit).toBe(5000);
    expect(applied.mgmt).toBeUndefined();
  });

  it("예시 계약서를 반영한 결과를 만든다. 종료 조건은 12개월·12개월이다", () => {
    const application = previewApplication(previewAppliedContract());

    expect(application).not.toBeNull();
    expect(application?.exit).toMatchObject(PREVIEW_EXIT);
    expect(application?.term_changes.map((change) => change.term_key)).toContain("monthly_rent");
    expect(application?.after.break_even_sales).not.toBe(application?.before.break_even_sales);
  });

  it("계산할 수 없는 값(인상률 100% 이상)이면 null 이다", () => {
    expect(previewApplication({ raise: 100 })).toBeNull();
  });
});
