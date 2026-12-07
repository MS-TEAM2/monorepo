import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isScreenBusy, QUIET_CHECK_MS, QUIET_TICKS, whenScreenQuiet } from "@/lib/quiet-screen";

function fakeDoc({ visible = true, navigating = false, found = false } = {}) {
  return {
    visibilityState: visible ? "visible" : "hidden",
    documentElement: { hasAttribute: (name: string) => navigating && name === "data-navigating" },
    querySelector: () => (found ? {} : null),
  };
}

describe("isScreenBusy", () => {
  it("아무것도 없으면 조용하다", () => {
    expect(isScreenBusy(fakeDoc())).toBe(false);
  });

  it("로딩 표시·창이 있거나 화면이 가려졌거나 전환 중이면 바쁘다", () => {
    expect(isScreenBusy(fakeDoc({ found: true }))).toBe(true);
    expect(isScreenBusy(fakeDoc({ visible: false }))).toBe(true);
    expect(isScreenBusy(fakeDoc({ navigating: true }))).toBe(true);
  });
});

describe("whenScreenQuiet", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("조용한 상태가 이어지면 한 번 알린다", () => {
    const done = vi.fn();
    whenScreenQuiet(done, () => false);
    vi.advanceTimersByTime(QUIET_CHECK_MS * (QUIET_TICKS - 1));
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(QUIET_CHECK_MS * 5);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("바쁜 동안에는 알리지 않고, 중간에 바빠지면 처음부터 센다", () => {
    const done = vi.fn();
    let busy = true;
    whenScreenQuiet(done, () => busy);
    vi.advanceTimersByTime(QUIET_CHECK_MS * 10);
    expect(done).not.toHaveBeenCalled();
    busy = false;
    vi.advanceTimersByTime(QUIET_CHECK_MS * (QUIET_TICKS - 1));
    busy = true;
    vi.advanceTimersByTime(QUIET_CHECK_MS);
    busy = false;
    vi.advanceTimersByTime(QUIET_CHECK_MS * (QUIET_TICKS - 1));
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(QUIET_CHECK_MS);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("취소하면 알리지 않는다", () => {
    const done = vi.fn();
    const cancel = whenScreenQuiet(done, () => false);
    cancel();
    vi.advanceTimersByTime(QUIET_CHECK_MS * 10);
    expect(done).not.toHaveBeenCalled();
  });
});
