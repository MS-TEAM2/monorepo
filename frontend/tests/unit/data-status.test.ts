import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FormulaBlock } from "@/components/screens/about-screen";
import { FORMULAS, PRIVACY_NOTES } from "@/lib/data-status";

describe("S11 자료 기준 안내", () => {
  it("개인정보 안내는 계약서 삭제를 단정하지 않는다", () => {
    const note = PRIVACY_NOTES.find((item) => item.startsWith("계약서 원본"));
    expect(note).toContain("처리 후 삭제를 요청해요");
    expect(note).toContain("지연될 수 있어요");
    expect(note).not.toContain("지워요");
  });

  it("계산 방법에 모델 이름을 보여 주지 않는다 (SCRUM-308)", () => {
    const text = JSON.stringify(FORMULAS);
    expect(text).not.toMatch(/Kaplan|로지스틱|LightGBM|모델/);
  });

  it("식은 항목 이름 아래에 조각마다 줄바꿈 없이 보여 준다", () => {
    const profit = FORMULAS.find((formula) => formula.title === "손익");
    if (!profit) throw new Error("손익 계산 방법이 없어요");
    const markup = renderToStaticMarkup(createElement(FormulaBlock, { formula: profit }));
    expect(markup).toContain("<dt");
    expect(markup).toContain("손익분기 매출");
    expect(markup).toContain('<span class="whitespace-nowrap">÷ (1 − 변동비율)</span>');
  });
});
