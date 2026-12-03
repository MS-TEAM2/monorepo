import { describe, expect, it, vi } from "vitest";

import { markHistoryNavigation, scrollPageTop, shouldScrollOnEnter, takeHistoryNavigation } from "@/lib/page-scroll";

describe("화면 이동 시 맨 위에서 시작 (SCRUM-331)", () => {
  it("문서를 애니메이션 없이 맨 위로 올린다", () => {
    const scrollTo = vi.fn();
    scrollPageTop({ scrollTo });
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: "instant" });
  });

  it("화면을 옮겨 새로 그리면 올리고, 첫 화면과 뒤로·앞으로 가기는 그대로 둔다", () => {
    expect(shouldScrollOnEnter({ firstPaint: false, fromHistory: false })).toBe(true);
    expect(shouldScrollOnEnter({ firstPaint: true, fromHistory: false })).toBe(false);
    expect(shouldScrollOnEnter({ firstPaint: false, fromHistory: true })).toBe(false);
  });

  it("뒤로 가기 기록은 한 번 꺼내면 지워진다", () => {
    expect(takeHistoryNavigation()).toBe(false);
    markHistoryNavigation();
    expect(takeHistoryNavigation()).toBe(true);
    expect(takeHistoryNavigation()).toBe(false);
  });
});
