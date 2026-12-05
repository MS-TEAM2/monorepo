import type { AppInfo } from "@ax/bridge";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  callApp: vi.fn(),
  getAppInfo: vi.fn(),
  registerPushDevice: vi.fn(),
  unregisterPushDevice: vi.fn(),
  sessionStatus: vi.fn(),
}));

vi.mock("@/lib/bridge", () => ({ callApp: mocks.callApp, getAppInfo: mocks.getAppInfo }));
vi.mock("@/lib/session", () => ({ getSessionStatus: mocks.sessionStatus }));
vi.mock("@/lib/api/push", () => ({
  registerPushDevice: mocks.registerPushDevice,
  unregisterPushDevice: mocks.unregisterPushDevice,
}));

import {
  forgetPushToken,
  getPushPermission,
  hasAskedForPush,
  isPushOptedOut,
  markAskedForPush,
  openPushSettings,
  PUSH_TOKEN_KEY,
  registerPush,
  setPushOptOut,
  supportsPush,
  supportsPushSettings,
  unregisterPush,
} from "@/lib/push";

const iosApp: AppInfo = { platform: "ios", appVersion: "0.1.0", bridgeVersion: 5 };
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
  mocks.sessionStatus.mockReturnValue("logged_in");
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

  it("로그아웃 상태(앱을 처음 열 때)는 권한만 받고 서버에 등록하지 않는다", async () => {
    mocks.sessionStatus.mockReturnValue("logged_out");
    mocks.callApp.mockResolvedValue({ status: "granted", token: TOKEN });

    expect(await registerPush({ prompt: true })).toBe("permitted");

    expect(mocks.registerPushDevice).not.toHaveBeenCalled();
    expect(storage.getItem(PUSH_TOKEN_KEY)).toBeNull();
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

describe("앱을 처음 열 때 허용 요청 기록", () => {
  it("한 번 물었다고 기억한다", () => {
    expect(hasAskedForPush()).toBe(false);
    markAskedForPush();
    expect(hasAskedForPush()).toBe(true);
  });
});

describe("알림 권한 상태·설정 앱 열기 (bridgeVersion 5)", () => {
  it("bridgeVersion 5 이상 iPhone 앱만 지원한다", () => {
    expect(supportsPushSettings(iosApp)).toBe(true);
    expect(supportsPushSettings({ ...iosApp, bridgeVersion: 4 })).toBe(false);
    expect(supportsPushSettings({ ...iosApp, platform: "android" })).toBe(false);
  });

  it("앱이 알려 준 권한 상태를 돌려준다", async () => {
    mocks.callApp.mockResolvedValue({ status: "denied" });

    expect(await getPushPermission()).toBe("denied");
    expect(mocks.callApp).toHaveBeenCalledWith("getPushPermission", {});
  });

  it("구버전 앱이거나 앱이 실패하면 unsupported 다", async () => {
    mocks.getAppInfo.mockReturnValue({ ...iosApp, bridgeVersion: 4 });
    expect(await getPushPermission()).toBe("unsupported");
    expect(mocks.callApp).not.toHaveBeenCalled();

    mocks.getAppInfo.mockReturnValue(iosApp);
    mocks.callApp.mockRejectedValue(new Error("x"));
    expect(await getPushPermission()).toBe("unsupported");
  });

  it("설정 앱을 연다. 구버전 앱에서는 열지 못한다", async () => {
    mocks.callApp.mockResolvedValue({ opened: true });
    expect(await openPushSettings()).toBe(true);

    mocks.getAppInfo.mockReturnValue({ ...iosApp, bridgeVersion: 4 });
    expect(await openPushSettings()).toBe(false);
  });
});

describe("설정에서 끈 기기 (SCRUM-381)", () => {
  it("끄면 기록하고 켜면 지운다", () => {
    expect(isPushOptedOut()).toBe(false);
    setPushOptOut(true);
    expect(isPushOptedOut()).toBe(true);
    setPushOptOut(false);
    expect(isPushOptedOut()).toBe(false);
  });
});
