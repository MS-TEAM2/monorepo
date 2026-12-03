import { describe, expect, it } from "vitest";

import { canStartDrag, shouldStayOpen } from "@/hooks/use-sheet-drag";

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

describe("canStartDrag (끌기를 시작할 자리)", () => {
  it("접힌 창은 어디서 눌러도 끌 수 있다", () => {
    expect(canStartDrag(true, false)).toBe(true);
    expect(canStartDrag(true, true)).toBe(true);
  });

  it("펼친 창은 손잡이·단계 탭 줄에서만 끈다", () => {
    expect(canStartDrag(false, true)).toBe(true);
    expect(canStartDrag(false, false)).toBe(false);
  });
});
