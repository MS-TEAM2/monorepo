import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import { Reveal, startCountUp, startEnter, useReducedMotionSafe } from "@/components/motion";
import { SurvivalChart } from "@/components/screens/survival-chart";
import type { SurvivalRow } from "@/lib/survival-view";

/** 손으로 한 프레임씩 넘기는 requestAnimationFrame */
function manualFrames() {
  let now = 0;
  let next = 1;
  const queue = new Map<number, (time: number) => void>();
  return {
    request: (callback: (time: number) => void) => {
      const id = next++;
      queue.set(id, callback);
      return id;
    },
    cancel: (id: number) => {
      queue.delete(id);
    },
    /** ms 만큼 시간을 보내고 기다리던 콜백을 부른다 */
    step(ms = 16) {
      now += ms;
      const due = [...queue.values()];
      queue.clear();
      for (const callback of due) callback(now);
    },
    get pending() {
      return queue.size;
    },
  };
}

const ROW: SurvivalRow = {
  year: 1,
  prob: 78,
  low: 70,
  high: 85,
  baseline: 72,
  scope: "서울 같은 업종",
  usesBaseline: false,
};

describe("서버와 첫 렌더가 같다 (React #418)", () => {
  const original = (globalThis as { window?: unknown }).window;
  afterEach(() => {
    (globalThis as { window?: unknown }).window = original;
  });

  // 브라우저가 동작 줄이기를 켠 상태를 흉내 낸다. 첫 렌더는 이 값을 읽지 않아야 한다
  function withReducedMotion() {
    (globalThis as { window?: unknown }).window = { matchMedia: () => ({ matches: true }) };
  }

  it("동작 줄이기를 켠 브라우저도 생존확률을 서버처럼 0.0%에서 시작한다", () => {
    const server = renderToStaticMarkup(createElement(SurvivalChart, { rows: [ROW] }));
    withReducedMotion();
    const browser = renderToStaticMarkup(createElement(SurvivalChart, { rows: [ROW] }));
    expect(browser).toBe(server);
    expect(browser).toContain("0.0");
    expect(browser).not.toContain("78.0");
  });

  it("useReducedMotionSafe 는 동작 줄이기를 켠 브라우저에서도 첫 렌더에 false 다", () => {
    withReducedMotion();
    function Probe() {
      return createElement("span", null, String(useReducedMotionSafe()));
    }
    expect(renderToStaticMarkup(createElement(Probe))).toBe("<span>false</span>");
  });

  it("Reveal 도 서버처럼 숨긴 상태에서 시작한다", () => {
    withReducedMotion();
    const html = renderToStaticMarkup(createElement(Reveal, null, "내용"));
    expect(html).toContain("opacity-0");
    expect(html).toContain('data-motion=""');
  });
});

describe("startEnter", () => {
  it("다음 프레임에 최종 상태가 된다", () => {
    const frames = manualFrames();
    const seen: boolean[] = [];
    startEnter((value) => seen.push(value), frames);
    expect(seen).toEqual([]);
    frames.step();
    expect(seen).toEqual([true]);
  });

  it("그 전에 사라지면 바꾸지 않는다", () => {
    const frames = manualFrames();
    const seen: boolean[] = [];
    const stop = startEnter((value) => seen.push(value), frames);
    stop();
    frames.step();
    expect(seen).toEqual([]);
  });
});

describe("startCountUp", () => {
  it("동작 줄이기면 올리지 않고 다음 프레임에 바로 최종값을 보여 준다", () => {
    const frames = manualFrames();
    const seen: number[] = [];
    startCountUp(78, { reduced: true }, (value) => seen.push(value), frames);
    frames.step();
    expect(seen).toEqual([78]);
    expect(frames.pending).toBe(0);
  });

  it("동작 줄이기가 아니면 0에서 차례로 올라 최종값에서 멈춘다", () => {
    const frames = manualFrames();
    const seen: number[] = [];
    startCountUp(78, { reduced: false, duration: 100 }, (value) => seen.push(value), frames);
    for (let i = 0; i < 12; i++) frames.step(16);
    expect(seen[0]).toBe(0);
    expect(seen.some((value) => value > 0 && value < 78)).toBe(true);
    expect(seen.at(-1)).toBe(78);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
    expect(frames.pending).toBe(0);
  });

  it("delay 동안은 0에 머문다", () => {
    const frames = manualFrames();
    const seen: number[] = [];
    startCountUp(50, { reduced: false, delay: 100, duration: 100 }, (value) => seen.push(value), frames);
    for (let i = 0; i < 6; i++) frames.step(16);
    expect(seen.every((value) => value === 0)).toBe(true);
  });

  it("그만두면 더 부르지 않는다", () => {
    const frames = manualFrames();
    const seen: number[] = [];
    const stop = startCountUp(78, { reduced: false }, (value) => seen.push(value), frames);
    frames.step();
    stop();
    frames.step();
    expect(seen).toHaveLength(1);
  });
});
