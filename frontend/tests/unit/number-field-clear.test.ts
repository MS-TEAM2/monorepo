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

describe("NumberField 라벨 칸 (SCRUM-253)", () => {
  const labelClass = (description?: string) => {
    const markup = renderToStaticMarkup(
      createElement(NumberField, { label: "기타 고정비", unit: "만원", value: "", onChange: () => {}, description }),
    );
    return markup.match(/<label[^>]*class="([^"]*)"/)?.[1] ?? "";
  };

  it("설명이 있으면 라벨 칸 폭을 고정해 위아래 설명의 세로선을 맞춘다", () => {
    expect(labelClass("통신비, 보험료처럼 매달 나가는 돈이에요.")).toContain("w-[5.5rem]");
  });

  it("설명이 없으면 라벨 글자 폭대로 둔다", () => {
    expect(labelClass()).not.toContain("w-[5.5rem]");
  });

  it("화면 폭에 따라 라벨 배치를 바꾸지 않는다", () => {
    expect(labelClass("설명")).not.toMatch(/\bsm:/);
  });
});
