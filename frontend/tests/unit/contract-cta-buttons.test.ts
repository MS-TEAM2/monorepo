import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ContractCtaButtons } from "@/components/screens/diagnosis-report-view";
import { NumberField } from "@/components/screens/number-field";

function buttonOrder(inApp: boolean): string[] {
  const markup = renderToStaticMarkup(
    createElement(ContractCtaButtons, { inApp, onGoGuide: () => {}, onGoContract: () => {} }),
  );
  return [...markup.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((match) => match[1].replace(/<[^>]+>/g, "").trim());
}

describe("결과 화면 계약서 안내 버튼 순서", () => {
  it("앱에서는 계약서 검토를 체크리스트보다 위에 둔다", () => {
    expect(buttonOrder(true)).toEqual(["임대차 계약서 검토하기", "체크리스트"]);
  });

  it("웹에서는 지금 순서(체크리스트 → 계약서 검토)를 지킨다", () => {
    expect(buttonOrder(false)).toEqual(["체크리스트", "임대차 계약서 검토하기"]);
  });
});

describe("NumberField 좁은 폭", () => {
  it("입력 칸의 기본 폭이 부모보다 넓어지지 않게 한다", () => {
    const markup = renderToStaticMarkup(
      createElement(NumberField, { label: "위약금", unit: "만원", value: "", onChange: () => {} }),
    );
    expect(markup).toMatch(/data-field="" class="min-w-0/);
    expect(markup).toMatch(/<input[^>]*class="[^"]*\bw-0\b/);
  });
});
