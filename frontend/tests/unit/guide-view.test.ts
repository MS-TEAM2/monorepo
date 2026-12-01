import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { GuideView } from "@/components/screens/guide-view";

const noop = () => {};
const render = (props: Partial<Parameters<typeof GuideView>[0]>) =>
  renderToStaticMarkup(createElement(GuideView, { onGoMap: noop, onGoContract: noop, onGoPolicy: noop, ...props }));

describe("체크리스트 단계 표시 (SCRUM-246)", () => {
  it("처음 업종을 고르는 동안에는 단계 표시를 보여 준다", () => {
    expect(render({})).toContain('aria-label="3단계 중 1단계"');
  });

  it("기록이 있어 체크리스트로 바로 오면 단계 표시가 없다", () => {
    const markup = render({
      savedRecord: { category: "korean", reportType: null, conditions: [], done: [] },
    });
    expect(markup).not.toContain("단계 중");
    expect(markup).toContain("체크리스트");
  });

  it("넘겨받은 업종으로 신고 종류가 정해지면 업종 고르기를 건너뛰고 조건부터 고른다", () => {
    expect(render({ initialCategory: "korean" })).toContain('aria-label="3단계 중 2단계"');
  });

  it("신고 종류를 골라야 하는 업종(카페)은 업종 단계에서 그 업종을 미리 고른 채로 시작한다", () => {
    const markup = render({ initialCategory: "cafe" });
    expect(markup).toContain('aria-label="3단계 중 1단계"');
    expect(markup).toMatch(/aria-checked="true"[^>]*>(?:(?!<\/button>)[\s\S])*카페/);
  });

  it("기록이 있으면 넘겨받은 업종보다 기록이 먼저다", () => {
    const markup = render({
      initialCategory: "cafe",
      savedRecord: { category: "korean", reportType: null, conditions: [], done: [] },
    });
    expect(markup).not.toContain("단계 중");
    expect(markup).toContain("한식 체크리스트");
  });
});
