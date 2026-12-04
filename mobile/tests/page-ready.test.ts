import { describe, expect, test } from "vitest";

import { isPageReadyMessage, PAGE_READY_MESSAGE, pageReadyScript } from "../src/lib/page-ready";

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
