import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { NumberField } from "@/components/screens/number-field";

function clearButton(value: string): string {
  const markup = renderToStaticMarkup(
    createElement(NumberField, { label: "월세", unit: "만원", value, onChange: () => {}, description: "설명" }),
  );
  const match = markup.match(/<button[^>]*>(?:(?!<\/button>).)*월세 비우기(?:(?!<\/button>).)*<\/button>/);
  expect(match).not.toBeNull();
  return match?.[0] ?? "";
}

describe("NumberField 값 비우기 버튼 (SCRUM-253)", () => {
  it("값이 있든 없든 같은 모양으로 늘 보인다", () => {
    for (const value of ["", "250"]) {
      const button = clearButton(value);
      expect(button).not.toContain("invisible");
      expect(button).not.toContain("disabled");
    }
    expect(clearButton("")).toBe(clearButton("250"));
  });
});
