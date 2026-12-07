import { describe, expect, it } from "vitest";

import { SHEET_HINT_TIMES_MS, shouldPlaySheetHint } from "@/lib/sheet-hint";

const BASE = { sheet: true, collapsed: true, hasResults: false, seen: false, demo: false };

describe("shouldPlaySheetHint (하단 창 끌어 올리기 힌트)", () => {
  it("접힌 하단 창을 처음 볼 때 재생한다", () => {
    expect(shouldPlaySheetHint(BASE)).toBe(true);
  });

  it("이 패널에서 펼쳐 봤으면 재생하지 않는다", () => {
    expect(shouldPlaySheetHint({ ...BASE, seen: true })).toBe(false);
  });

  it("분석 후에는 재생하지 않는다", () => {
    expect(shouldPlaySheetHint({ ...BASE, hasResults: true })).toBe(false);
  });

  it("펼친 창, 사이드 패널, 둘러보기 중에는 재생하지 않는다", () => {
    expect(shouldPlaySheetHint({ ...BASE, collapsed: false })).toBe(false);
    expect(shouldPlaySheetHint({ ...BASE, sheet: false })).toBe(false);
    expect(shouldPlaySheetHint({ ...BASE, demo: true })).toBe(false);
  });
});

describe("SHEET_HINT_TIMES_MS", () => {
  it("조용해지고 1초 뒤 한 번, 1.5초 뒤 한 번 더 재생한다", () => {
    expect(SHEET_HINT_TIMES_MS).toEqual([1000, 2500]);
  });
});
