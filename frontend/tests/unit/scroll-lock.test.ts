import { describe, expect, it } from "vitest";

import { coachScrollBlock } from "@/lib/coach-marks";
import { lockPageScroll, type ScrollLockDocument } from "@/lib/scroll-lock";

type Listener = (event: Event) => void;

function fakeDocument(style: { overflow: string; scrollbarGutter: string } = { overflow: "", scrollbarGutter: "" }) {
  const listeners = new Map<string, Set<Listener>>();
  const doc: ScrollLockDocument & { listeners: typeof listeners } = {
    listeners,
    documentElement: { style },
    addEventListener: (type, listener, options) => {
      expect(options).toMatchObject({ passive: false, capture: true });
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)?.add(listener);
    },
    removeEventListener: (type, listener) => {
      listeners.get(type)?.delete(listener);
    },
  };
  return doc;
}

function dispatch(doc: ReturnType<typeof fakeDocument>, type: string, cancelable = true) {
  const result = { prevented: false, stopped: false };
  const event = {
    cancelable,
    preventDefault: () => (result.prevented = true),
    stopPropagation: () => (result.stopped = true),
  } as unknown as Event;
  for (const listener of doc.listeners.get(type) ?? []) listener(event);
  return result;
}

const fire = (doc: ReturnType<typeof fakeDocument>, type: string, cancelable = true) =>
  dispatch(doc, type, cancelable).prevented;

describe("lockPageScroll", () => {
  it("잠그면 페이지가 스크롤되지 않고 끌기·휠이 막힌다", () => {
    const doc = fakeDocument();
    lockPageScroll(doc);
    expect(doc.documentElement.style.overflow).toBe("hidden");
    expect(doc.documentElement.style.scrollbarGutter).toBe("stable");
    expect(fire(doc, "touchmove")).toBe(true);
    expect(fire(doc, "wheel")).toBe(true);
  });

  it("하단 시트·지도 끌기가 화면 요소에 닿지 않는다", () => {
    const doc = fakeDocument();
    lockPageScroll(doc);
    expect(dispatch(doc, "pointermove")).toEqual({ prevented: false, stopped: true });
    expect(dispatch(doc, "touchmove")).toEqual({ prevented: true, stopped: true });
  });

  it("누르기(pointerdown·click)는 막지 않는다", () => {
    const doc = fakeDocument();
    lockPageScroll(doc);
    expect(doc.listeners.has("click")).toBe(false);
    expect(doc.listeners.has("pointerdown")).toBe(false);
    expect(doc.listeners.has("pointerup")).toBe(false);
  });

  it("막을 수 없는 이벤트는 건드리지 않는다", () => {
    const doc = fakeDocument();
    lockPageScroll(doc);
    expect(fire(doc, "touchmove", false)).toBe(false);
  });

  it("풀면 잠그기 전 값으로 돌아가고 리스너가 남지 않는다", () => {
    const doc = fakeDocument({ overflow: "clip", scrollbarGutter: "" });
    const release = lockPageScroll(doc);
    release();
    expect(doc.documentElement.style).toEqual({ overflow: "clip", scrollbarGutter: "" });
    expect(dispatch(doc, "touchmove")).toEqual({ prevented: false, stopped: false });
    expect(dispatch(doc, "wheel")).toEqual({ prevented: false, stopped: false });
    expect(dispatch(doc, "pointermove")).toEqual({ prevented: false, stopped: false });
  });

  it("두 번 풀어도 그 사이에 바뀐 값을 덮어쓰지 않는다", () => {
    const doc = fakeDocument();
    const release = lockPageScroll(doc);
    release();
    // 풀린 뒤 다른 창(팝업)이 잠갔다
    doc.documentElement.style.overflow = "hidden";
    release();
    expect(doc.documentElement.style.overflow).toBe("hidden");
  });
});

describe("coachScrollBlock", () => {
  const vh = 667;

  it("위아래 여백 안에 다 보이면 스크롤하지 않는다", () => {
    expect(coachScrollBlock({ top: 200, bottom: 300, height: 100 }, vh)).toBeNull();
  });

  it("짧은 요소가 화면 가장자리에 걸리거나 밖이면 가운데로 옮긴다", () => {
    expect(coachScrollBlock({ top: 40, bottom: 140, height: 100 }, vh)).toBe("center");
    expect(coachScrollBlock({ top: 900, bottom: 1000, height: 100 }, vh)).toBe("center");
  });

  it("여백을 뺀 화면보다 긴 요소는 위쪽부터 보이게 한다", () => {
    expect(coachScrollBlock({ top: 300, bottom: 1100, height: 800 }, vh)).toBe("start");
    expect(coachScrollBlock({ top: -200, bottom: 600, height: 800 }, vh)).toBe("start");
  });

  it("다 보여도 가운데가 다른 요소(하단에 붙은 버튼)에 가려 있으면 가운데로 옮긴다", () => {
    expect(coachScrollBlock({ top: 523, bottom: 579, height: 56 }, vh)).toBeNull();
    expect(coachScrollBlock({ top: 523, bottom: 579, height: 56 }, vh, { covered: true })).toBe("center");
    expect(coachScrollBlock({ top: 300, bottom: 1100, height: 800 }, vh, { covered: true })).toBe("start");
  });

  it("긴 요소가 이미 위쪽 여백에 맞춰져 있으면 다시 스크롤하지 않는다", () => {
    expect(coachScrollBlock({ top: 72, bottom: 872, height: 800 }, vh)).toBeNull();
  });
});
