import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { GuideView } from "@/components/screens/guide-view";

const noop = () => {};
const render = (props: Partial<Parameters<typeof GuideView>[0]>) =>
  renderToStaticMarkup(createElement(GuideView, { onGoMap: noop, onGoContract: noop, onGoPolicy: noop, ...props }));

describe("체크리스트 단계 표시 (SCRUM-246)", () => {
  it("처음 업종을 고르는 동안에는 단계 표시를 보여 준다", () => {
    expect(render({})).toContain('aria-label="2단계 중 1단계"');
  });

  it("기록이 있어 체크리스트로 바로 오면 단계 표시가 없다", () => {
    const markup = render({
      savedRecord: { category: "korean", reportType: null, conditions: [], done: [] },
    });
    expect(markup).not.toContain("단계 중");
    expect(markup).toContain("체크리스트");
  });

  it("넘겨받은 업종으로 신고 종류가 정해지면 업종 고르기를 건너뛰고 조건부터 고른다", () => {
    expect(render({ initialCategory: "korean" })).toContain('aria-label="2단계 중 2단계"');
  });

  it("신고 종류를 골라야 하는 업종(카페)은 업종 단계에서 그 업종을 미리 고른 채로 시작한다", () => {
    const markup = render({ initialCategory: "cafe" });
    expect(markup).toContain('aria-label="2단계 중 1단계"');
    expect(markup).toMatch(/aria-checked="true"[^>]*>(?:(?!<\/button>)[\s\S])*카페/);
  });

  it("기록이 있으면 넘겨받은 업종보다 기록이 먼저다", () => {
    const markup = render({
      initialCategory: "cafe",
      savedRecord: { category: "korean", reportType: null, conditions: [], done: ["hygiene-education"] },
    });
    expect(markup).not.toContain("단계 중");
    expect(markup).toContain("한식 체크리스트");
  });

  it("체크한 기록이 있는데 다른 업종에서 오면 뒤에는 기록(한식) 체크리스트가 있다 (바꿀지는 모달로 묻는다)", () => {
    const markup = render({
      initialCategory: "cafe",
      savedRecord: { category: "korean", reportType: null, conditions: [], done: ["hygiene-education"] },
    });
    expect(markup).toContain("한식 체크리스트");
  });

  it("기록에 체크한 항목이 없으면 다른 업종에서 올 때 넘겨받은 업종으로 새로 시작한다", () => {
    const markup = render({
      initialCategory: "chinese",
      savedRecord: { category: "korean", reportType: null, conditions: [], done: [] },
    });
    expect(markup).toContain('aria-label="2단계 중 2단계"');
  });

  it("같은 업종에서 오면 안내 없이 기록을 연다", () => {
    const markup = render({
      initialCategory: "korean",
      savedRecord: { category: "korean", reportType: null, conditions: [], done: ["hygiene-education"] },
    });
    expect(markup).toContain("한식 체크리스트");
  });
});

describe("체크리스트 진행 표시 (SCRUM-282)", () => {
  const markupWith = (done: string[]) =>
    render({ savedRecord: { category: "korean", reportType: null, conditions: [], done } });

  it("진행률 링·완료 수·다음 할 일과 누를 수 있는 시기 막대를 보여 준다", () => {
    const markup = markupWith([]);
    expect(markup).toContain("전체 진행");
    expect(markup).toMatch(/0\/\d+개 완료/);
    expect(markup).toContain("다음 할 일 · ");
    // 0% 면 링을 그리지 않는다. 하나 체크하면 끝부분이 흐려지는 주황 링이다
    expect(markup).not.toContain("conic-gradient");
    expect(markupWith(["building-use"])).toContain("conic-gradient(var(--primary)");
    expect(markup).toContain('aria-label="체크리스트 시기"');
    expect(markup).toMatch(/aria-pressed="true"/);
  });

  it("체크한 항목이 있으면 체크 지우기를 보여 준다", () => {
    expect(markupWith([])).not.toContain("체크 지우기");
    expect(markupWith(["building-use"])).toContain("체크 지우기");
  });
});
