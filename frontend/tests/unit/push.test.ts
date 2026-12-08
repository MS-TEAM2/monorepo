import type { AppInfo } from "@ax/bridge";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  callApp: vi.fn(),
  getAppInfo: vi.fn(),
  registerPushDevice: vi.fn(),
  unregisterPushDevice: vi.fn(),
  sessionStatus: vi.fn(),
  sessionVersion: vi.fn(),
  consentStatus: vi.fn(),
}));

vi.mock("@/lib/bridge", () => ({ callApp: mocks.callApp, getAppInfo: mocks.getAppInfo }));
vi.mock("@/lib/session", () => ({ getSessionStatus: mocks.sessionStatus, getSessionVersion: mocks.sessionVersion }));
vi.mock("@/lib/consent", () => ({ getConsentStatus: mocks.consentStatus }));
vi.mock("@/lib/api/push", () => ({
  registerPushDevice: mocks.registerPushDevice,
  unregisterPushDevice: mocks.unregisterPushDevice,
}));

import {
  forgetPushToken,
  getPushPermission,
  hasAskedForPush,
  markAskedForPush,
  openPushSettings,
  PUSH_TOKEN_KEY,
  registerPush,
  supportsPush,
  supportsPushSettings,
  unregisterPush,
} from "@/lib/push";

const iosApp: AppInfo = { platform: "ios", appVersion: "0.1.0", bridgeVersion: 5 };
const TOKEN = "ExponentPushToken[abcdefghijklmnopqrstuv]";
const TOKEN_B = "ExponentPushToken[bcdefghijklmnopqrstuvw]";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

let storage: ReturnType<typeof memoryStorage>;
let sessionVersion = 0;

beforeEach(() => {
  sessionVersion += 10;
  storage = memoryStorage();
  vi.stubGlobal("localStorage", storage);
  mocks.getAppInfo.mockReturnValue(iosApp);
  for (const mock of Object.values(mocks)) if (mock !== mocks.getAppInfo) mock.mockReset();
  mocks.sessionStatus.mockReturnValue("logged_in");
  mocks.sessionVersion.mockReturnValue(sessionVersion);
  mocks.consentStatus.mockReturnValue("agreed");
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

  it("약관 확인 전에는 권한만 받고, 확인 뒤 다시 부르면 서버에 등록한다", async () => {
    mocks.consentStatus.mockReturnValue("checking");
    mocks.callApp.mockResolvedValue({ status: "granted", token: TOKEN });

    expect(await registerPush({ prompt: true })).toBe("permitted");
    expect(mocks.registerPushDevice).not.toHaveBeenCalled();

    mocks.consentStatus.mockReturnValue("agreed");
    expect(await registerPush({ prompt: false })).toBe("registered");
    expect(mocks.registerPushDevice).toHaveBeenCalledOnce();
  });

  it("A의 네이티브 응답이 B 로그인 뒤 도착하면 B 기기 등록에 끼어들지 않는다", async () => {
    let finishA: (value: { status: "granted"; token: string }) => void = () => {};
    mocks.callApp
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishA = resolve;
          }),
      )
      .mockResolvedValueOnce({ status: "granted", token: TOKEN_B });

    const oldRegistration = registerPush({ prompt: false });
    mocks.sessionVersion.mockReturnValue(sessionVersion + 1);
    const currentRegistration = registerPush({ prompt: false });
    expect(await currentRegistration).toBe("registered");
    finishA({ status: "granted", token: TOKEN });

    expect(await oldRegistration).toBe("permitted");
    expect(mocks.registerPushDevice).toHaveBeenCalledTimes(1);
    expect(mocks.registerPushDevice).toHaveBeenCalledWith(TOKEN_B);
    expect(storage.getItem(PUSH_TOKEN_KEY)).toBe(TOKEN_B);
  });

  it("첫 권한 창 중 B의 무음 조회가 거부돼도 창이 닫히면 B 기기를 다시 등록한다", async () => {
    let finishPermission: (value: { status: "granted"; token: string }) => void = () => {};
    mocks.callApp
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishPermission = resolve;
          }),
      )
      .mockResolvedValueOnce({ status: "denied" })
      .mockResolvedValueOnce({ status: "granted", token: TOKEN_B });

    const firstPermission = registerPush({ prompt: true });
    mocks.sessionVersion.mockReturnValue(sessionVersion + 1);
    expect(await registerPush({ prompt: false })).toBe("denied");
    finishPermission({ status: "granted", token: TOKEN });

    expect(await firstPermission).toBe("permitted");
    await vi.waitFor(() => expect(mocks.registerPushDevice).toHaveBeenCalledWith(TOKEN_B));
    expect(mocks.registerPushDevice).not.toHaveBeenCalledWith(TOKEN);
  });

  it("A의 서버 등록이 늦어도 B 등록을 마지막에 보내고 A 토큰을 이 기기에 쓰지 않는다", async () => {
    let enteredA: () => void = () => {};
    const startedA = new Promise<void>((resolve) => {
      enteredA = resolve;
    });
    let finishA: () => void = () => {};
    mocks.registerPushDevice.mockImplementationOnce(() => {
      enteredA();
      return new Promise<void>((resolve) => {
        finishA = resolve;
      });
    });
    mocks.callApp
      .mockResolvedValueOnce({ status: "granted", token: TOKEN })
      .mockResolvedValueOnce({ status: "granted", token: TOKEN_B });

    const oldRegistration = registerPush({ prompt: false });
    await startedA;
    mocks.sessionVersion.mockReturnValue(sessionVersion + 1);
    const currentRegistration = registerPush({ prompt: false });
    finishA();

    expect(await oldRegistration).toBe("permitted");
    expect(await currentRegistration).toBe("registered");
    expect(mocks.registerPushDevice.mock.calls.map(([token]) => token)).toEqual([TOKEN, TOKEN_B]);
    expect(storage.getItem(PUSH_TOKEN_KEY)).toBe(TOKEN_B);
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

  it("진행 중인 등록이 끝난 뒤 토큰을 해제한다", async () => {
    let entered: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let finish: () => void = () => {};
    mocks.registerPushDevice.mockImplementationOnce(() => {
      entered();
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    mocks.callApp.mockResolvedValue({ status: "granted", token: TOKEN });

    const registration = registerPush({ prompt: false });
    await started;
    const removal = unregisterPush();
    finish();
    await registration;
    await removal;

    expect(mocks.unregisterPushDevice).toHaveBeenCalledTimes(1);
    expect(mocks.unregisterPushDevice).toHaveBeenCalledWith(TOKEN);
    expect(storage.getItem(PUSH_TOKEN_KEY)).toBeNull();
  });

  it("해제 중 늦은 네이티브 응답은 A를 다시 등록하지 않고 다음 B 세션은 등록한다", async () => {
    let finishNative: (value: { status: "granted"; token: string }) => void = () => {};
    mocks.callApp.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishNative = resolve;
        }),
    );
    const oldRegistration = registerPush({ prompt: false });
    const removal = unregisterPush();
    finishNative({ status: "granted", token: TOKEN });

    expect(await oldRegistration).toBe("permitted");
    await removal;
    expect(mocks.registerPushDevice).not.toHaveBeenCalled();

    mocks.sessionVersion.mockReturnValue(sessionVersion + 1);
    mocks.callApp.mockResolvedValueOnce({ status: "granted", token: TOKEN_B });
    expect(await registerPush({ prompt: false })).toBe("registered");
    expect(mocks.registerPushDevice).toHaveBeenCalledWith(TOKEN_B);
  });

  it("계정이 바뀐 뒤에는 이전 계정에서 시작한 해제로 B의 토큰을 지우지 않는다", async () => {
    storage.setItem(PUSH_TOKEN_KEY, TOKEN_B);
    const removal = unregisterPush();
    mocks.sessionVersion.mockReturnValue(sessionVersion + 1);

    await removal;

    expect(mocks.unregisterPushDevice).not.toHaveBeenCalled();
    expect(storage.getItem(PUSH_TOKEN_KEY)).toBe(TOKEN_B);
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
