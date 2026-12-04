import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createSettler } from "@/lib/settle";

describe("월세 슬라이더: 멈췄을 때만 결과 반영 (createSettler)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("움직이는 동안은 넘기지 않고, 멈추면 마지막 값만 한 번 넘긴다", () => {
    const onSettle = vi.fn();
    const settler = createSettler<number>(onSettle, 200);
    settler.push(100);
    vi.advanceTimersByTime(100);
    settler.push(110);
    vi.advanceTimersByTime(100);
    settler.push(120);
    expect(onSettle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(onSettle).toHaveBeenCalledTimes(1);
    expect(onSettle).toHaveBeenCalledWith(120);
  });

  it("손을 놓으면 기다리지 않고 바로 넘기고, 이미 넘긴 값은 다시 넘기지 않는다", () => {
    const onSettle = vi.fn();
    const settler = createSettler<number>(onSettle, 200);
    settler.push(300);
    expect(settler.flush()).toBe(300);
    expect(onSettle).toHaveBeenCalledWith(300);
    vi.advanceTimersByTime(500);
    expect(settler.flush()).toBe(300);
    expect(onSettle).toHaveBeenCalledTimes(1);
  });

  it("밖에서 정한 값(버튼)은 다시 넘기지 않고, 취소하면 기다리던 값을 버린다", () => {
    const onSettle = vi.fn();
    const settler = createSettler<number>(onSettle, 200);
    settler.sync(250);
    settler.push(250);
    vi.advanceTimersByTime(200);
    expect(onSettle).not.toHaveBeenCalled();
    settler.push(260);
    settler.cancel();
    vi.advanceTimersByTime(500);
    expect(onSettle).not.toHaveBeenCalled();
    expect(settler.flush()).toBe(250);
  });

  it("기본 타이머는 window 가 아닌 객체에서 불러도 된다 (브라우저 Illegal invocation 방지)", () => {
    const realSet = globalThis.setTimeout;
    const realClear = globalThis.clearTimeout;
    // 브라우저처럼 this 가 globalThis 가 아니면 던지는 타이머로 바꿔 끼운다
    const strictSet = function (this: unknown, fn: () => void, ms?: number) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return realSet(fn, ms);
    };
    const strictClear = function (this: unknown, id?: ReturnType<typeof setTimeout>) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      realClear(id);
    };
    vi.stubGlobal("setTimeout", strictSet);
    vi.stubGlobal("clearTimeout", strictClear);
    try {
      const onSettle = vi.fn();
      const settler = createSettler<number>(onSettle, 200);
      expect(() => {
        settler.push(100);
        settler.push(110);
      }).not.toThrow();
      vi.advanceTimersByTime(200);
      expect(onSettle).toHaveBeenCalledWith(110);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
