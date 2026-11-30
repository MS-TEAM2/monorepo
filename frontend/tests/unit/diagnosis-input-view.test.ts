import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DiagnosisInputView } from "@/components/screens/diagnosis-input-view";
import { buildDongSummary } from "@/lib/mock/startup/calc";
import { CATEGORIES, INITIAL_FORM, NEIGHBORHOODS } from "@/lib/mock/startup/data";

const neighborhood = NEIGHBORHOODS[0]!;
const category = CATEGORIES[0]!;

function render(hasSelection: boolean): string {
  return renderToStaticMarkup(
    createElement(DiagnosisInputView, {
      neighborhood,
      category,
      radiusM: 300,
      radiusStats: { activeCount: 10, open1yCount: 2, close1yCount: 1 },
      dongSummary: buildDongSummary(neighborhood, category),
      hasSelection,
      formState: INITIAL_FORM,
      onChangeForm: () => {},
      onFillExample: () => {},
      usedExample: false,
      exampleConfirmed: false,
      onToggleExampleConfirm: () => {},
      onBackToMap: () => {},
      onRunDiagnosis: () => {},
      isRunning: false,
    }),
  );
}

describe("DiagnosisInputView 탐색 정보 단계", () => {
  it("상권지도에서 고르지 않고 오면 지도로 안내하고 면적·다음을 숨긴다", () => {
    const markup = render(false);

    expect(markup).toContain("상권지도에서 고르기");
    expect(markup).not.toContain("매장 면적");
    expect(markup).not.toContain("다음");
    expect(markup).not.toContain("진단할 주소");
  });

  it("상권지도에서 고르고 오면 고른 동·업종과 면적 입력을 보여 준다", () => {
    const markup = render(true);

    expect(markup).toContain(`${neighborhood.name} · ${category.label}`);
    expect(markup).toContain("매장 면적");
    expect(markup).toContain("변경");
    expect(markup).not.toContain("상권지도에서 고르기");
  });
});
