import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WebToAppMessage } from "@ax/bridge";

const browserMocks = vi.hoisted(() => ({
  openAuthSessionAsync: vi.fn(),
  dismissAuthSession: vi.fn(),
}));

const nativeMocks = vi.hoisted(() => ({
  scanDocument: vi.fn(),
  impactAsync: vi.fn(),
  notificationAsync: vi.fn(),
}));

vi.mock("expo-web-browser", () => browserMocks);
vi.mock("expo-haptics", () => ({
  impactAsync: nativeMocks.impactAsync,
  notificationAsync: nativeMocks.notificationAsync,
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" },
  NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" },
}));
vi.mock("react-native-document-scanner-plugin", () => ({
  default: { scanDocument: nativeMocks.scanDocument },
  ResponseType: { Base64: "base64" },
  ScanDocumentResponseStatus: { Success: "success", Cancel: "cancel" },
}));
vi.mock("react-native", () => ({
  Linking: { openURL: vi.fn() },
  Share: { share: vi.fn(), sharedAction: "shared" },
}));

import { handleBridgeMessage } from "../src/lib/bridge-handler";

const authMessage = (url = "https://api.example.com/api/v1/auth/google/start") => {
  const startUrl = new URL(url);
  if (startUrl.search === "") {
    startUrl.search = new URLSearchParams({ client: "app", code_challenge: "A".repeat(43) }).toString();
  }
  return {
    id: "auth-1",
    type: "openAuthSession",
    payload: { url: startUrl.href, returnUrl: "axservice://auth/callback", timeoutMs: 100 },
  } satisfies WebToAppMessage;
};

describe("로그인 브리지 처리", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("시스템 브라우저의 취소를 웹에 전달한다", async () => {
    browserMocks.openAuthSessionAsync.mockResolvedValue({ type: "cancel" });
    await expect(handleBridgeMessage(authMessage())).resolves.toEqual({
      id: "auth-1",
      ok: true,
      result: { type: "cancel" },
    });
  });

  it("고정 콜백 주소의 성공 결과를 전달한다", async () => {
    browserMocks.openAuthSessionAsync.mockResolvedValue({
      type: "success",
      url: "axservice://auth/callback?code=one-time",
    });
    await expect(handleBridgeMessage(authMessage())).resolves.toEqual({
      id: "auth-1",
      ok: true,
      result: { type: "success", url: "axservice://auth/callback?code=one-time" },
    });
  });

  it("허용하지 않은 콜백 주소를 거부한다", async () => {
    browserMocks.openAuthSessionAsync.mockResolvedValue({ type: "success", url: "https://example.com/?code=x" });
    await expect(handleBridgeMessage(authMessage())).resolves.toMatchObject({ id: "auth-1", ok: false });
  });

  it("제한 시간 뒤 세션을 닫고 timeout을 전달한다", async () => {
    vi.useFakeTimers();
    browserMocks.openAuthSessionAsync.mockReturnValue(new Promise(() => {}));
    const handling = handleBridgeMessage(authMessage());
    await vi.advanceTimersByTimeAsync(100);
    await expect(handling).resolves.toEqual({
      id: "auth-1",
      ok: true,
      result: { type: "timeout" },
    });
    expect(browserMocks.dismissAuthSession).toHaveBeenCalledOnce();
  });

  it("허용되지 않은 시작 주소를 열지 않는다", async () => {
    await expect(
      handleBridgeMessage(authMessage("http://api.example.com/api/v1/auth/google/start")),
    ).resolves.toMatchObject({
      id: "auth-1",
      ok: false,
    });
    expect(browserMocks.openAuthSessionAsync).not.toHaveBeenCalled();
  });
});

describe("문서 스캔·진동 브리지 처리 (bridgeVersion 3)", () => {
  afterEach(() => vi.clearAllMocks());

  it("스캔한 이미지를 base64 로 돌려주고 요청 쪽수를 넘으면 자른다", async () => {
    nativeMocks.scanDocument.mockResolvedValue({ status: "success", scannedImages: ["a", "b", "c"] });

    const response = await handleBridgeMessage({
      id: "s1",
      type: "scanDocument",
      payload: { maxPages: 2, quality: 70 },
    });

    expect(nativeMocks.scanDocument).toHaveBeenCalledWith({
      maxNumDocuments: 2,
      croppedImageQuality: 70,
      responseType: "base64",
    });
    expect(response).toEqual({ id: "s1", ok: true, result: { images: ["a", "b"] } });
  });

  it("스캔을 취소하면 빈 목록", async () => {
    nativeMocks.scanDocument.mockResolvedValue({ status: "cancel" });

    const response = await handleBridgeMessage({
      id: "s2",
      type: "scanDocument",
      payload: { maxPages: 3, quality: 70 },
    });

    expect(response).toEqual({ id: "s2", ok: true, result: { images: [] } });
  });

  it("진동 종류에 맞는 햅틱을 부른다", async () => {
    await handleBridgeMessage({ id: "h1", type: "haptic", payload: { style: "success" } });
    await handleBridgeMessage({ id: "h2", type: "haptic", payload: { style: "light" } });

    expect(nativeMocks.notificationAsync).toHaveBeenCalledWith("success");
    expect(nativeMocks.impactAsync).toHaveBeenCalledWith("light");
  });
});
