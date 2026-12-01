import { describe, expect, it } from "vitest";

import { diagnosisInputSummary, NOT_ENTERED } from "@/lib/diagnosis-summary";
import { EXAMPLE_FORM, INITIAL_FORM } from "@/lib/mock/startup/data";

const valueOf = (groups: ReturnType<typeof diagnosisInputSummary>, label: string) =>
  groups.flatMap((g) => g.rows).find((r) => r.label === label)?.value;

describe("진단 입력값 요약 (SCRUM-247)", () => {
  const address = "서울 마포구 양화로 160";

  it("위치·업종·면적과 금액을 만원 단위로, 월세에는 부가세 기준을 붙인다", () => {
    const form = {
      ...INITIAL_FORM,
      ...EXAMPLE_FORM,
      areaM2: "33",
      rentMan: "250",
      rentVatSeparate: true,
      keyMoneyMan: "15000",
    };
    const groups = diagnosisInputSummary({ address, categoryName: "카페", form });
    expect(groups.map((g) => g.title)).toEqual(["위치·업종", "월 비용", "매출", "초기 비용"]);
    expect(valueOf(groups, "위치")).toBe(address);
    expect(valueOf(groups, "업종")).toBe("카페");
    expect(valueOf(groups, "매장 면적")).toBe("33㎡");
    expect(valueOf(groups, "월세")).toBe("250만원 (부가세 별도)");
    expect(valueOf(groups, "권리금")).toBe("1억 5,000만원");
    expect(valueOf(groups, "변동비율")).toBe(`${Number(form.variableCostRate)}%`);
    expect(
      valueOf(
        diagnosisInputSummary({ address, categoryName: "카페", form: { ...form, rentVatSeparate: false } }),
        "월세",
      ),
    ).toBe("250만원 (부가세 포함)");
  });

  it("비어 있는 값은 '입력 안 함'으로 보여 준다", () => {
    const form = { ...INITIAL_FORM, areaM2: "", expectedSalesMan: "", keyMoneyMan: " " };
    const groups = diagnosisInputSummary({ address, categoryName: "한식", form });
    expect(valueOf(groups, "매장 면적")).toBe(NOT_ENTERED);
    expect(valueOf(groups, "예상 월매출")).toBe(NOT_ENTERED);
    expect(valueOf(groups, "권리금")).toBe(NOT_ENTERED);
  });

  it("중도 종료 조건(결과 화면의 가정 값)은 요약에 넣지 않는다", () => {
    const labels = diagnosisInputSummary({ address, categoryName: "카페", form: INITIAL_FORM })
      .flatMap((g) => g.rows)
      .map((r) => r.label);
    expect(labels.some((l) => /위약금|원상복구|종료|인상률/.test(l))).toBe(false);
  });
});
