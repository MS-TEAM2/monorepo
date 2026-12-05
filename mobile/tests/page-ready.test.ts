import { describe, expect, test } from "vitest";

import {
  isPageAliveMessage,
  isPageReadyMessage,
  PAGE_ALIVE_MESSAGE,
  PAGE_READY_MESSAGE,
  pageAliveScript,
  pageReadyScript,
  shouldCheckAlive,
} from "../src/lib/page-ready";

/** 스크립트를 가짜 document·window 위에서 실행한다. DOMContentLoaded 는 fire() 로 일으킨다 */
function run(readyState: string, withBridge = true) {
  const sent: string[] = [];
  const handlers: (() => void)[] = [];
  const document = {
    readyState,
    addEventListener: (name: string, handler: () => void) => {
      if (name === "DOMContentLoaded") handlers.push(handler);
    },
  };
  const window = withBridge ? { ReactNativeWebView: { postMessage: (m: string) => sent.push(m) } } : {};
  new Function("document", "window", pageReadyScript())(document, window);
  return { sent, fire: () => handlers.forEach((h) => h()) };
}

describe("pageReadyScript", () => {
  test("HTML 을 읽는 중이면 DOMContentLoaded 때 준비 신호를 한 번 보낸다", () => {
    const page = run("loading");
    expect(page.sent).toEqual([]);
    page.fire();
    expect(page.sent).toEqual([PAGE_READY_MESSAGE]);
  });

  test("스크립트가 늦게 돌아 이미 지났으면 바로 보낸다 (안드로이드)", () => {
    expect(run("interactive").sent).toEqual([PAGE_READY_MESSAGE]);
    expect(run("complete").sent).toEqual([PAGE_READY_MESSAGE]);
  });

  test("웹뷰 밖(ReactNativeWebView 없음)에서는 아무것도 하지 않는다", () => {
    expect(() => run("complete", false)).not.toThrow();
  });

  test("injectJavaScript 규칙대로 true 로 끝난다", () => {
    expect(pageReadyScript().endsWith("true;")).toBe(true);
  });
});

describe("isPageReadyMessage", () => {
  test("준비 신호만 알아본다", () => {
    expect(isPageReadyMessage(PAGE_READY_MESSAGE)).toBe(true);
    expect(isPageReadyMessage(JSON.stringify({ id: "1", type: "share", payload: {} }))).toBe(false);
    expect(isPageReadyMessage("")).toBe(false);
  });
});

describe("생존 확인 (흰 화면 방지)", () => {
  test("살아 있는 웹은 답을 보내고, 웹뷰 밖에서는 아무것도 하지 않는다", () => {
    const sent: string[] = [];
    new Function("window", pageAliveScript())({ ReactNativeWebView: { postMessage: (m: string) => sent.push(m) } });
    expect(sent).toEqual([PAGE_ALIVE_MESSAGE]);
    expect(() => new Function("window", pageAliveScript())({})).not.toThrow();
    expect(pageAliveScript().endsWith("true;")).toBe(true);
  });

  test("답 메시지만 알아본다", () => {
    expect(isPageAliveMessage(PAGE_ALIVE_MESSAGE)).toBe(true);
    expect(isPageAliveMessage(PAGE_READY_MESSAGE)).toBe(false);
  });

  test("오래 가려져 있다 돌아왔을 때만 확인한다", () => {
    expect(shouldCheckAlive(null, 10_000)).toBe(false);
    expect(shouldCheckAlive(9_000, 10_000)).toBe(false);
    expect(shouldCheckAlive(1_000, 10_000)).toBe(true);
  });
});
