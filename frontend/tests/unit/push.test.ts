import type { AppInfo } from "@ax/bridge";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  callApp: vi.fn(),
  getAppInfo: vi.fn(),
  registerPushDevice: vi.fn(),
  unregisterPushDevice: vi.fn(),
}));

vi.mock("@/lib/bridge", () => ({ callApp: mocks.callApp, getAppInfo: mocks.getAppInfo }));
vi.mock("@/lib/api/push", () => ({
  registerPushDevice: mocks.registerPushDevice,
  unregisterPushDevice: mocks.unregisterPushDevice,
}));

import {
  forgetPushToken,
  hasAskedForPush,
  markAskedForPush,
  PUSH_TOKEN_KEY,
  registerPush,
  supportsPush,
  unregisterPush,
} from "@/lib/push";
import { closePushOptIn, isPushOptInOpen, offerPushOptIn } from "@/lib/push-prompt";

const iosApp: AppInfo = { platform: "ios", appVersion: "0.1.0", bridgeVersion: 4 };
const TOKEN = "ExponentPushToken[abcdefghijklmnopqrstuv]";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

let storage: ReturnType<typeof memoryStorage>;

beforeEach(() => {
  storage = memoryStorage();
  vi.stubGlobal("localStorage", storage);
  mocks.getAppInfo.mockReturnValue(iosApp);
  for (const mock of Object.values(mocks)) if (mock !== mocks.getAppInfo) mock.mockReset();
  closePushOptIn();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("supportsPush", () => {
  it("iPhone 앱의 bridgeVersion 4 이상만 지원한다", () => {
    expect(supportsPush(iosApp)).toBe(true);
    expect(supportsPush({ ...iosApp, bridgeVersion: 3 })).toBe(false);
    expect(supportsPush({ ...iosApp, platform: "android" })).toBe(false);
    expect(supportsPush(null)).toBe(false);
  });
});

describe("registerPush", () => {
  it("앱에서 받은 토큰을 서버에 등록하고 이 기기에 기억한다", async () => {
    mocks.callApp.mockResolvedValue({ status: "granted", token: TOKEN });

    expect(await registerPush({ prompt: true })).toBe("registered");

    expect(mocks.callApp).toHaveBeenCalledWith("registerPush", { prompt: true }, expect.any(Object));
    expect(mocks.registerPushDevice).toHaveBeenCalledWith(TOKEN);
    expect(storage.getItem(PUSH_TOKEN_KEY)).toBe(TOKEN);
  });

  it("허용하지 않았으면 서버를 부르지 않는다", async () => {
    mocks.callApp.mockResolvedValue({ status: "denied" });

    expect(await registerPush({ prompt: false })).toBe("denied");

    expect(mocks.registerPushDevice).not.toHaveBeenCalled();
  });

  it("앱이 아니거나 Android·구버전 앱이면 앱을 부르지 않는다", async () => {
    mocks.getAppInfo.mockReturnValue({ ...iosApp, platform: "android" });

    expect(await registerPush({ prompt: true })).toBe("unsupported");
    expect(mocks.callApp).not.toHaveBeenCalled();
  });

  it("앱이나 서버가 실패해도 예외를 던지지 않는다", async () => {
    mocks.callApp.mockResolvedValue({ status: "granted", token: TOKEN });
    mocks.registerPushDevice.mockRejectedValue(new Error("offline"));

    expect(await registerPush({ prompt: false })).toBe("failed");
    expect(storage.getItem(PUSH_TOKEN_KEY)).toBeNull();
  });
});

describe("unregisterPush", () => {
  it("기억한 토큰을 서버에서 지우고 이 기기의 기록도 비운다", async () => {
    storage.setItem(PUSH_TOKEN_KEY, TOKEN);

    await unregisterPush();

    expect(mocks.unregisterPushDevice).toHaveBeenCalledWith(TOKEN);
    expect(storage.getItem(PUSH_TOKEN_KEY)).toBeNull();
  });

  it("서버가 실패해도 로그아웃을 막지 않는다", async () => {
    storage.setItem(PUSH_TOKEN_KEY, TOKEN);
    mocks.unregisterPushDevice.mockRejectedValue(new Error("offline"));

    await expect(unregisterPush()).resolves.toBeUndefined();
    expect(storage.getItem(PUSH_TOKEN_KEY)).toBeNull();
  });

  it("기억한 토큰이 없으면 서버를 부르지 않는다", async () => {
    await unregisterPush();

    expect(mocks.unregisterPushDevice).not.toHaveBeenCalled();
  });

  it("탈퇴·데이터 삭제는 기록만 비운다", () => {
    storage.setItem(PUSH_TOKEN_KEY, TOKEN);

    forgetPushToken();

    expect(storage.getItem(PUSH_TOKEN_KEY)).toBeNull();
    expect(mocks.unregisterPushDevice).not.toHaveBeenCalled();
  });
});

describe("알림 안내(offerPushOptIn)", () => {
  it("iPhone 앱에서 처음 한 번만 연다", () => {
    offerPushOptIn(iosApp);
    expect(isPushOptInOpen()).toBe(true);

    closePushOptIn();
    markAskedForPush();
    offerPushOptIn(iosApp);

    expect(hasAskedForPush()).toBe(true);
    expect(isPushOptInOpen()).toBe(false);
  });

  it("브라우저·Android·구버전 앱에는 열지 않는다", () => {
    offerPushOptIn(null);
    offerPushOptIn({ ...iosApp, platform: "android" });
    offerPushOptIn({ ...iosApp, bridgeVersion: 3 });

    expect(isPushOptInOpen()).toBe(false);
  });
});
