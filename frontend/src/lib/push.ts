/**
 * 푸시 알림 등록 (F18·F19). iPhone 앱(bridgeVersion 4 이상)에서만 동작하고 그 밖에는 아무것도 하지 않는다.
 * Android 앱·웹 브라우저·구버전 앱은 지금처럼 화면이 결과를 다시 조회한다.
 * 푸시 토큰은 이 기기의 localStorage 에만 두고, 로그아웃할 때 서버에서 지우는 데 쓴다. 로그에 남기지 않는다.
 */
import { type AppInfo, NATIVE_PUSH_BRIDGE_VERSION, NATIVE_PUSH_SETTINGS_BRIDGE_VERSION } from "@ax/bridge";

import { registerPushDevice, unregisterPushDevice } from "@/lib/api/push";
import { callApp, getAppInfo } from "@/lib/bridge";
import { getConsentStatus } from "@/lib/consent";
import { getSessionStatus, getSessionVersion } from "@/lib/session";

export const PUSH_TOKEN_KEY = "jcs.push.token.v1";
/** 앱을 처음 열 때 알림 허용을 이미 물었는지 */
export const PUSH_ASKED_KEY = "jcs.push.asked.v1";

/** 권한 창을 기다리는 시간 */
const REGISTER_TIMEOUT_MS = 60_000;

// 같은 웹뷰에서 A의 늦은 등록이 B의 등록·해제 뒤에 도착하지 않도록 서버 변경을 순서대로 보낸다.
let lastPushChange: Promise<void> = Promise.resolve();
let registrationStoppedForSession: number | null = null;

function queuePushChange<T>(change: () => Promise<T>): Promise<T> {
  const operation = lastPushChange.then(change);
  lastPushChange = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
}

function canRegisterForSession(version: number): boolean {
  return (
    version !== registrationStoppedForSession &&
    version === getSessionVersion() &&
    getSessionStatus() === "logged_in" &&
    getConsentStatus() === "agreed"
  );
}

export function supportsPush(info: AppInfo | null): boolean {
  return info !== null && info.platform === "ios" && info.bridgeVersion >= NATIVE_PUSH_BRIDGE_VERSION;
}

/** 알림 권한 상태와 설정 앱 열기는 bridgeVersion 5 부터 쓸 수 있다 */
export function supportsPushSettings(info: AppInfo | null): boolean {
  return supportsPush(info) && info !== null && info.bridgeVersion >= NATIVE_PUSH_SETTINGS_BRIDGE_VERSION;
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // 저장하지 못해도 알림 동작에는 영향이 없다
  }
}

export function hasAskedForPush(): boolean {
  return readStorage(PUSH_ASKED_KEY) !== null;
}

export function markAskedForPush(): void {
  writeStorage(PUSH_ASKED_KEY, "1");
}

export type PushRegistration = "registered" | "permitted" | "denied" | "unsupported" | "failed";

export type PushPermission = "granted" | "denied" | "undetermined" | "unsupported";

/** 이 기기의 알림 권한. 권한 창은 띄우지 않는다. 구버전 앱은 알 수 없어 unsupported */
export async function getPushPermission(): Promise<PushPermission> {
  if (!supportsPushSettings(getAppInfo())) return "unsupported";
  try {
    return (await callApp("getPushPermission", {})).status;
  } catch {
    return "unsupported";
  }
}

/** 거부한 알림 권한을 켜러 이 앱의 OS 설정을 연다 */
export async function openPushSettings(): Promise<boolean> {
  if (!supportsPushSettings(getAppInfo())) return false;
  try {
    return (await callApp("openAppSettings", {})).opened;
  } catch {
    return false;
  }
}

/**
 * 앱에서 토큰을 받아 서버에 등록한다. prompt 가 false 면 이미 허용한 때만 등록하고 권한 창을 띄우지 않는다
 * (로그인할 때 조용히 다시 등록하는 용도). 알림은 꾸밈이라 어떤 실패도 화면 흐름을 막지 않는다.
 */
export async function registerPush({ prompt }: { prompt: boolean }): Promise<PushRegistration> {
  if (!supportsPush(getAppInfo())) return "unsupported";
  const requestedSession = getSessionVersion();
  try {
    const result = await callApp("registerPush", { prompt }, { timeoutMs: REGISTER_TIMEOUT_MS });
    if (result.status !== "granted") return result.status;
    // 앱을 처음 열어 허용을 받은 동안 로그인·계정·약관 상태가 바뀌면 현재 계정의 별도 동기화에 맡긴다.
    if (requestedSession !== getSessionVersion()) {
      // 첫 권한 창이 열려 있을 때 B의 prompt:false 조회는 아직 거부될 수 있다. 창이 끝난 뒤 B로 다시 조회한다.
      if (prompt && getSessionStatus() === "logged_in" && getConsentStatus() === "agreed") {
        void registerPush({ prompt: false });
      }
      return "permitted";
    }
    if (!canRegisterForSession(requestedSession)) return "permitted";
    return await queuePushChange<PushRegistration>(async () => {
      if (!canRegisterForSession(requestedSession)) return "permitted";
      await registerPushDevice(result.token);
      // 해제 요청이 이미 줄에 있어도 토큰을 기록해야 그 요청이 이 등록을 바로 지울 수 있다.
      if (requestedSession !== getSessionVersion()) return "permitted";
      writeStorage(PUSH_TOKEN_KEY, result.token);
      return "registered";
    });
  } catch {
    return "failed";
  }
}

/** 이 기기의 토큰을 서버에서 지운다. 로그아웃하기 전에 부르며, 실패해도 로그아웃을 막지 않는다 */
export async function unregisterPush(): Promise<void> {
  const requestedSession = getSessionVersion();
  // 네이티브 권한 응답이 뒤늦게 돌아와도 이 세션의 등록을 해제 뒤에 다시 보내지 않는다.
  registrationStoppedForSession = requestedSession;
  try {
    await queuePushChange(async () => {
      if (requestedSession !== getSessionVersion()) return;
      const token = readStorage(PUSH_TOKEN_KEY);
      if (token === null) return;
      writeStorage(PUSH_TOKEN_KEY, null);
      await unregisterPushDevice(token);
    });
  } catch {
    // 서버가 확인하지 못해도 이 기기에서는 더 이상 쓰지 않는다. 다음 발송 때 서버가 해제된 토큰을 지운다
  }
}

/** 탈퇴·데이터 삭제는 서버가 토큰을 지우므로 이 기기의 기록만 비운다 */
export function forgetPushToken(): void {
  writeStorage(PUSH_TOKEN_KEY, null);
}
