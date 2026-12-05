import { describe, expect, test } from "vitest";

import { parseWebToAppMessage, resolvePushRoute, toInjectedResponse } from "../src/index";

describe("parseWebToAppMessage", () => {
  test("올바른 공유 요청을 받아들인다", () => {
    const raw = JSON.stringify({ id: "1", type: "share", payload: { message: "안녕", url: "https://example.com" } });

    expect(parseWebToAppMessage(raw)).toEqual({
      id: "1",
      type: "share",
      payload: { message: "안녕", url: "https://example.com" },
    });
  });

  test.each([
    ["JSON 이 아님", "not json"],
    ["모르는 요청", JSON.stringify({ id: "1", type: "deleteAll", payload: {} })],
    ["id 없음", JSON.stringify({ type: "share", payload: { message: "a" } })],
    ["payload 형식 틀림", JSON.stringify({ id: "1", type: "share", payload: { message: 1 } })],
    ["payload 없음", JSON.stringify({ id: "1", type: "openExternal" })],
  ])("%s 이면 null", (_, raw) => {
    expect(parseWebToAppMessage(raw)).toBeNull();
  });
});

test("응답 주입 코드는 수신 함수가 없어도 오류를 내지 않는 형태다", () => {
  const code = toInjectedResponse({ id: "1", ok: true, result: { shared: true } });

  expect(code).toContain("window.__axBridgeReceive && window.__axBridgeReceive(");
  expect(code.endsWith("true;")).toBe(true);
});

describe("scanDocument · haptic (bridgeVersion 3)", () => {
  test("쪽수·화질이 범위 안이면 스캔 요청을 받아들인다", () => {
    const raw = JSON.stringify({ id: "1", type: "scanDocument", payload: { maxPages: 10, quality: 70 } });
    expect(parseWebToAppMessage(raw)?.type).toBe("scanDocument");
  });

  test.each([
    { maxPages: 0, quality: 70 },
    { maxPages: 11, quality: 70 },
    { maxPages: 2.5, quality: 70 },
    { maxPages: 3, quality: 5 },
  ])("범위를 벗어난 스캔 요청 %o 은 null", (payload) => {
    expect(parseWebToAppMessage(JSON.stringify({ id: "1", type: "scanDocument", payload }))).toBeNull();
  });

  test("정해진 진동 종류만 받는다", () => {
    expect(
      parseWebToAppMessage(JSON.stringify({ id: "1", type: "haptic", payload: { style: "success" } })),
    ).not.toBeNull();
    expect(parseWebToAppMessage(JSON.stringify({ id: "1", type: "haptic", payload: { style: "buzz" } }))).toBeNull();
  });
});

describe("registerPush (bridgeVersion 4)", () => {
  test("prompt 여부가 있는 요청을 받아들인다", () => {
    const raw = JSON.stringify({ id: "1", type: "registerPush", payload: { prompt: false } });
    expect(parseWebToAppMessage(raw)?.type).toBe("registerPush");
  });

  test.each([{}, { prompt: "yes" }, { prompt: 1 }])("prompt 가 불리언이 아닌 %o 은 null", (payload) => {
    expect(parseWebToAppMessage(JSON.stringify({ id: "1", type: "registerPush", payload }))).toBeNull();
  });
});

describe("getPushPermission·openAppSettings (bridgeVersion 5)", () => {
  test.each(["getPushPermission", "openAppSettings"])("%s 는 빈 payload 로 받아들인다", (type) => {
    expect(parseWebToAppMessage(JSON.stringify({ id: "1", type, payload: {} }))?.type).toBe(type);
  });

  test("payload 가 객체가 아니면 null", () => {
    expect(parseWebToAppMessage(JSON.stringify({ id: "1", type: "openAppSettings", payload: null }))).toBeNull();
  });
});

describe("resolvePushRoute 정기 알림 topic", () => {
  test.each([
    ["explore", "/explore"],
    ["diagnose", "/diagnose"],
    ["report", "/report"],
    ["guide", "/guide"],
    ["policy", "/policy"],
    ["contract", "/contract"],
  ])("%s 는 %s 로 간다", (topic, route) => {
    expect(resolvePushRoute({ kind: "hourly_reminder", topic })).toBe(route);
  });
});

describe("resolvePushRoute", () => {
  const id = "0b7e6c3a-5d2f-4c1e-9a8b-1234567890ab";

  test("계약서 분석 완료는 조건 확인 화면으로 간다", () => {
    expect(resolvePushRoute({ kind: "contract_result", result: "completed", contract_id: id })).toBe(
      `/contract/review?id=${id}`,
    );
  });

  test("계약서 분석 실패는 계약서 올리기 화면으로 간다", () => {
    expect(resolvePushRoute({ kind: "contract_result", result: "failed", contract_id: id })).toBe("/contract");
  });

  test("정기 알림은 홈으로 간다", () => {
    expect(resolvePushRoute({ kind: "hourly_reminder" })).toBe("/");
    expect(resolvePushRoute({ kind: "hourly_reminder", topic: "unknown" })).toBe("/");
    expect(resolvePushRoute({ kind: "hourly_reminder", topic: "__proto__" })).toBe("/");
  });

  test.each([
    ["data 가 없음", undefined],
    ["객체가 아님", "/contract"],
    ["모르는 종류", { kind: "open_url", url: "https://evil.example" }],
    ["계약 ID 가 UUID 가 아님", { kind: "contract_result", result: "completed", contract_id: "../../admin" }],
    ["계약 ID 가 없음", { kind: "contract_result", result: "completed" }],
    ["모르는 결과", { kind: "contract_result", result: "other", contract_id: id }],
  ])("%s 이면 null", (_, data) => {
    expect(resolvePushRoute(data)).toBeNull();
  });
});
