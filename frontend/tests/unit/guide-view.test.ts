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
});
