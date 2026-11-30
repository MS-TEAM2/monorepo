import { describe, expect, it } from "vitest";

import {
  collapsesPanel,
  EMPTY_DRAFT,
  isCompleteDraft,
  mapLayers,
  opensSummary,
  type EntryDraft,
} from "@/lib/entry-draft";
import { INITIAL_PIN, NEIGHBORHOODS } from "@/lib/mock/startup/data";

const located: EntryDraft = { ...EMPTY_DRAFT, neighborhood: NEIGHBORHOODS[0]!, pin: INITIAL_PIN };

describe("시작 선택 조건 (specs/area-map R3)", () => {
  it("처음엔 업종 전체(빈 배열)와 반경 500m이고, 관심 상권만 고르면 지도에 반영할 수 있다", () => {
    expect(EMPTY_DRAFT.categories).toEqual([]);
    expect(EMPTY_DRAFT.radiusM).toBe(500);
    expect(isCompleteDraft(EMPTY_DRAFT)).toBe(false);
    expect(isCompleteDraft(located)).toBe(true);
  });
});

describe("지도 표시 단계", () => {
  it("관심 상권을 고르기 전에는 바탕 지도만 그린다", () => {
    expect(mapLayers({ applied: false, analyzed: false })).toEqual({
      pin: false,
      radius: false,
      stores: false,
      summary: false,
    });
  });

  it("조건이 반영되면 위치·반경·매장을, 분석하기까지 누르면 요약도 그린다", () => {
    expect(mapLayers({ applied: true, analyzed: false })).toEqual({
      pin: true,
      radius: true,
      stores: true,
      summary: false,
    });
    expect(mapLayers({ applied: true, analyzed: true }).summary).toBe(true);
  });
});

describe("시작 선택 패널 접기 (SCRUM-207)", () => {
  it("분석하기와 처음 자동 적용은 패널을 접는다", () => {
    expect(collapsesPanel("analyze")).toBe(true);
    expect(collapsesPanel("auto-apply")).toBe(true);
  });

  it("반영된 조건을 바꿀 때는 이어서 고칠 수 있게 펼친 채로 둔다 (SCRUM-219)", () => {
    expect(collapsesPanel("change")).toBe(false);
  });
});

describe("분석하기 후 상권 요약 창 (SCRUM-213)", () => {
  it("분석하기를 누를 때마다 접어 둔 요약 창을 다시 펼친다", () => {
    expect(opensSummary("analyze")).toBe(true);
  });

  it("조건 변경이나 자동 적용은 요약 창을 펼치지 않는다", () => {
    expect(opensSummary("change")).toBe(false);
    expect(opensSummary("auto-apply")).toBe(false);
  });
});
