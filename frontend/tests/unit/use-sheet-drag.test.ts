import { describe, expect, it } from "vitest";

import { shouldStayOpen } from "@/hooks/use-sheet-drag";

describe("shouldStayOpen (앱 하단 분석창 끌기)", () => {
  it("접힌 창은 충분히 끌어 올려야 펼친다", () => {
    expect(shouldStayOpen(true, 49)).toBe(true);
    expect(shouldStayOpen(true, 48)).toBe(false);
    expect(shouldStayOpen(true, 20)).toBe(false);
  });

  it("접힌 창을 아래로 끌면 접힌 채로 둔다", () => {
    expect(shouldStayOpen(true, -80)).toBe(false);
  });

  it("펼친 창은 충분히 끌어 내려야 접는다", () => {
    expect(shouldStayOpen(false, -49)).toBe(false);
    expect(shouldStayOpen(false, -48)).toBe(true);
    expect(shouldStayOpen(false, -10)).toBe(true);
  });

  it("펼친 창을 위로 끌면 펼친 채로 둔다", () => {
    expect(shouldStayOpen(false, 60)).toBe(true);
  });
});
