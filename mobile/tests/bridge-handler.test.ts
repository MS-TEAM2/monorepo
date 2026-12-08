import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WebToAppMessage } from "@ax/bridge";

const browserMocks = vi.hoisted(() => ({
  openAuthSessionAsync: vi.fn(),
  dismissAuthSession: vi.fn(),
}));

const nativeMocks = vi.hoisted(() => ({
  impactAsync: vi.fn(),
  notificationAsync: vi.fn(),
}));

const linkingMocks = vi.hoisted(() => ({ openURL: vi.fn() }));

const pushMocks = vi.hoisted(() => ({
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  getExpoPushTokenAsync: vi.fn(),
  platform: { OS: "ios" },
}));

vi.mock("expo-web-browser", () => browserMocks);
vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: { eas: { projectId: "project-1" } } }, easConfig: undefined },
}));
vi.mock("expo-notifications", () => ({
  getPermissionsAsync: pushMocks.getPermissionsAsync,
  requestPermissionsAsync: pushMocks.requestPermissionsAsync,
  getExpoPushTokenAsync: pushMocks.getExpoPushTokenAsync,
  setNotificationHandler: vi.fn(),
  addNotificationResponseReceivedListener: vi.fn(() => ({ remove: vi.fn() })),
  getLastNotificationResponseAsync: vi.fn(async () => null),
  clearLastNotificationResponseAsync: vi.fn(async () => {}),
  DEFAULT_ACTION_IDENTIFIER: "default",
}));
vi.mock("expo-haptics", () => ({
  impactAsync: nativeMocks.impactAsync,
  notificationAsync: nativeMocks.notificationAsync,
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" },
  NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" },
}));
vi.mock("react-native", () => ({
  Platform: pushMocks.platform,
  Linking: { openURL: linkingMocks.openURL },
  Share: { share: vi.fn(), sharedAction: "shared" },
}));

import { handleBridgeMessage } from "../src/lib/bridge-handler";
import { currentScan, finishScan } from "../src/lib/scan-session";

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
    vi.stubEnv("EXPO_PUBLIC_API_BASE_URL", "https://api.example.com");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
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

  it("다른 API 호스트의 로그인 시작 주소를 열지 않는다", async () => {
    await expect(
      handleBridgeMessage(authMessage("https://api.example.com.evil.example/api/v1/auth/google/start")),
    ).resolves.toMatchObject({ id: "auth-1", ok: false });
    expect(browserMocks.openAuthSessionAsync).not.toHaveBeenCalled();
  });
});

describe("외부 주소 브리지 처리", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(["https://example.com/path", "tel:+821012345678", "mailto:team@example.com", "sms:+821012345678"])(
    "허용한 외부 주소만 OS로 연다: %s",
    async (url) => {
      await expect(
        handleBridgeMessage({ id: "external-1", type: "openExternal", payload: { url } }),
      ).resolves.toMatchObject({ id: "external-1", ok: true });
      expect(linkingMocks.openURL).toHaveBeenCalledWith(url);
    },
  );

  it.each(["http://example.com", "javascript:alert(1)", "data:text/html,hello", "axservice://auth/callback"])(
    "금지한 주소는 OS에 전달하지 않는다: %s",
    async (url) => {
      await expect(
        handleBridgeMessage({ id: "external-2", type: "openExternal", payload: { url } }),
      ).resolves.toMatchObject({ id: "external-2", ok: false });
      expect(linkingMocks.openURL).not.toHaveBeenCalled();
    },
  );
});

describe("문서 스캔·진동 브리지 처리 (bridgeVersion 3)", () => {
  afterEach(() => vi.clearAllMocks());

  it("스캐너 화면을 띄우고, 찍은 이미지를 base64 로 돌려주며 요청 쪽수를 넘으면 자른다", async () => {
    const pending = handleBridgeMessage({
      id: "s1",
      type: "scanDocument",
      payload: { maxPages: 2, quality: 70 },
    });

    const request = currentScan();
    expect(request).toMatchObject({ maxPages: 2, quality: 70 });
    finishScan(request?.id ?? -1, ["a", "b", "c"]);

    expect(await pending).toEqual({ id: "s1", ok: true, result: { images: ["a", "b"] } });
    expect(currentScan()).toBeNull();
  });

  it("스캔을 취소하면 빈 목록", async () => {
    const pending = handleBridgeMessage({
      id: "s2",
      type: "scanDocument",
      payload: { maxPages: 3, quality: 70 },
    });
    finishScan(currentScan()?.id ?? -1, []);

    expect(await pending).toEqual({ id: "s2", ok: true, result: { images: [] } });
  });

  it("스캐너가 열린 채로 새 요청이 오면 앞의 요청은 빈 목록으로 끝낸다", async () => {
    const first = handleBridgeMessage({ id: "s3", type: "scanDocument", payload: { maxPages: 3, quality: 70 } });
    const second = handleBridgeMessage({ id: "s4", type: "scanDocument", payload: { maxPages: 3, quality: 70 } });

    expect(await first).toEqual({ id: "s3", ok: true, result: { images: [] } });
    finishScan(currentScan()?.id ?? -1, ["x"]);
    expect(await second).toEqual({ id: "s4", ok: true, result: { images: ["x"] } });
  });

  it("진동 종류에 맞는 햅틱을 부른다", async () => {
    await handleBridgeMessage({ id: "h1", type: "haptic", payload: { style: "success" } });
    await handleBridgeMessage({ id: "h2", type: "haptic", payload: { style: "light" } });

    expect(nativeMocks.notificationAsync).toHaveBeenCalledWith("success");
    expect(nativeMocks.impactAsync).toHaveBeenCalledWith("light");
  });
});

describe("registerPush", () => {
  const request = (prompt: boolean) =>
    ({ id: "push-1", type: "registerPush", payload: { prompt } }) satisfies WebToAppMessage;

  beforeEach(() => {
    pushMocks.platform.OS = "ios";
    pushMocks.getPermissionsAsync.mockReset();
    pushMocks.requestPermissionsAsync.mockReset();
    pushMocks.getExpoPushTokenAsync.mockReset();
  });

  it("이미 허용했으면 묻지 않고 토큰을 준다", async () => {
    pushMocks.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    pushMocks.getExpoPushTokenAsync.mockResolvedValue({ data: "ExponentPushToken[abc]" });

    const response = await handleBridgeMessage(request(false));

    expect(response).toEqual({
      id: "push-1",
      ok: true,
      result: { status: "granted", token: "ExponentPushToken[abc]" },
    });
    expect(pushMocks.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(pushMocks.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: "project-1" });
  });

  it("prompt 가 false 면 허용하지 않은 사용자에게 권한 창을 띄우지 않는다", async () => {
    pushMocks.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });

    const response = await handleBridgeMessage(request(false));

    expect(response).toEqual({ id: "push-1", ok: true, result: { status: "denied" } });
    expect(pushMocks.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it("prompt 가 true 면 권한을 묻고 허용하면 토큰을 준다", async () => {
    pushMocks.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
    pushMocks.requestPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    pushMocks.getExpoPushTokenAsync.mockResolvedValue({ data: "ExponentPushToken[abc]" });

    const response = await handleBridgeMessage(request(true));

    expect(response).toMatchObject({ ok: true, result: { status: "granted" } });
    expect(pushMocks.requestPermissionsAsync).toHaveBeenCalledOnce();
  });

  it("사용자가 거부했으면 denied 이고 다시 묻지 않는다", async () => {
    pushMocks.getPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });

    const response = await handleBridgeMessage(request(true));

    expect(response).toEqual({ id: "push-1", ok: true, result: { status: "denied" } });
    expect(pushMocks.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it("Android 는 푸시를 쓰지 않아 unsupported 다", async () => {
    pushMocks.platform.OS = "android";

    const response = await handleBridgeMessage(request(true));

    expect(response).toEqual({ id: "push-1", ok: true, result: { status: "unsupported" } });
    expect(pushMocks.getPermissionsAsync).not.toHaveBeenCalled();
  });

  it("토큰을 얻지 못하면 오류로 돌려준다", async () => {
    pushMocks.getPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
    pushMocks.getExpoPushTokenAsync.mockRejectedValue(new Error("simulator"));

    const response = await handleBridgeMessage(request(false));

    expect(response).toMatchObject({ id: "push-1", ok: false });
  });
});
