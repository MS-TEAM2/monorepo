import { describe, expect, it, vi } from "vitest";

import {
  markHistoryNavigation,
  restoreScroll,
  scrollPageTop,
  shouldScrollOnEnter,
  takeHistoryNavigation,
} from "@/lib/page-scroll";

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

describe("탭으로 돌아왔을 때 보던 위치 복원 (SCRUM-379)", () => {
  /** 화면 높이가 늘어나기 전에는 그 위치까지 내려가지 못하는 창 */
  function fakeWindow(reachableAfter: number) {
    let calls = 0;
    const win = {
      scrollY: 0,
      innerHeight: 800,
      document: {} as Document,
      scrollTo: vi.fn((options?: ScrollToOptions | number) => {
        calls += 1;
        if (calls >= reachableAfter && typeof options === "object") win.scrollY = options.top ?? 0;
      }),
    };
    return win;
  }

  it("바로 내려갈 수 있으면 한 번에 이동한다", () => {
    const win = fakeWindow(1);
    const timers: Array<() => void> = [];

    restoreScroll(420, win, (callback) => timers.push(callback));

    expect(win.scrollTo).toHaveBeenCalledTimes(1);
    expect(win.scrollY).toBe(420);
    expect(timers).toHaveLength(0);
  });

  it("데이터를 받기 전이라 내려갈 수 없으면 다시 시도하고 닿으면 멈춘다", () => {
    const win = fakeWindow(3);
    const timers: Array<() => void> = [];
    const setTimer = (callback: () => void) => timers.push(callback);

    restoreScroll(420, win, setTimer);
    while (timers.length > 0) timers.shift()?.();

    expect(win.scrollTo).toHaveBeenCalledTimes(3);
    expect(win.scrollY).toBe(420);
  });

  it("끝내 닿지 못해도 시도 횟수를 넘기지 않는다", () => {
    const win = fakeWindow(99);
    const timers: Array<() => void> = [];
    const setTimer = (callback: () => void) => timers.push(callback);

    restoreScroll(420, win, setTimer);
    while (timers.length > 0) timers.shift()?.();

    expect(win.scrollTo).toHaveBeenCalledTimes(6);
  });
});
