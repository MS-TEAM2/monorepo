/**
 * 푸시 알림 등록 (F18·F19). iPhone 앱(bridgeVersion 4 이상)에서만 동작하고 그 밖에는 아무것도 하지 않는다.
 * Android 앱·웹 브라우저·구버전 앱은 지금처럼 화면이 결과를 다시 조회한다.
 * 푸시 토큰은 이 기기의 localStorage 에만 두고, 로그아웃할 때 서버에서 지우는 데 쓴다. 로그에 남기지 않는다.
 */
import { type AppInfo, NATIVE_PUSH_BRIDGE_VERSION, NATIVE_PUSH_SETTINGS_BRIDGE_VERSION } from "@ax/bridge";

import { registerPushDevice, unregisterPushDevice } from "@/lib/api/push";
import { callApp, getAppInfo } from "@/lib/bridge";
import { getSessionStatus } from "@/lib/session";

export const PUSH_TOKEN_KEY = "jcs.push.token.v1";
/** 앱을 처음 열 때 알림 허용을 이미 물었는지 */
export const PUSH_ASKED_KEY = "jcs.push.asked.v1";

/** 사용자가 설정에서 푸시 알림을 껐다. 켜 둘 때까지 앱을 열어도 이 기기를 다시 등록하지 않는다 (SCRUM-381) */
export const PUSH_OPTOUT_KEY = "jcs.push.optout.v1";

/** 권한 창을 기다리는 시간 */
const REGISTER_TIMEOUT_MS = 60_000;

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

export function isPushOptedOut(): boolean {
  return readStorage(PUSH_OPTOUT_KEY) !== null;
}

export function setPushOptOut(optedOut: boolean): void {
  writeStorage(PUSH_OPTOUT_KEY, optedOut ? "1" : null);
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
  try {
    const result = await callApp("registerPush", { prompt }, { timeoutMs: REGISTER_TIMEOUT_MS });
    if (result.status !== "granted") return result.status;
    // 로그아웃 상태(앱을 처음 열 때)는 권한만 받아 둔다. 로그인하면 PushSync 가 토큰을 등록한다
    if (getSessionStatus() !== "logged_in") return "permitted";
    await registerPushDevice(result.token);
    writeStorage(PUSH_TOKEN_KEY, result.token);
    return "registered";
  } catch {
    return "failed";
  }
}

/** 이 기기의 토큰을 서버에서 지운다. 로그아웃하기 전에 부르며, 실패해도 로그아웃을 막지 않는다 */
export async function unregisterPush(): Promise<void> {
  const token = readStorage(PUSH_TOKEN_KEY);
  if (token === null) return;
  writeStorage(PUSH_TOKEN_KEY, null);
  try {
    await unregisterPushDevice(token);
  } catch {
    // 서버가 확인하지 못해도 이 기기에서는 더 이상 쓰지 않는다. 다음 발송 때 서버가 해제된 토큰을 지운다
  }
}

/** 탈퇴·데이터 삭제는 서버가 토큰을 지우므로 이 기기의 기록만 비운다 */
export function forgetPushToken(): void {
  writeStorage(PUSH_TOKEN_KEY, null);
}
