import { apiRequest } from "./client";
import type { components } from "./schema";

/**
 * 푸시 알림 API (A43~A46, docs/api/openapi.yaml). 로그인 필요. iPhone 앱만 쓴다.
 * 푸시는 꾸밈 기능이라 401 이어도 로그인 화면으로 보내지 않고 조용히 실패한다.
 */
export type PushSettings = components["schemas"]["PushSettingsResponse"];

const DEVICES_PATH = "/api/v1/push-devices";
const SETTINGS_PATH = "/api/v1/push-settings";
/** 설정은 바꾸는 요청(A43·A44·A46)이 끝나면 캐시가 비워지므로 길게 둬도 된다 */
const SETTINGS_CACHE_MS = 5 * 60_000;

/** A43. 204 */
export async function registerPushDevice(token: string): Promise<void> {
  await apiRequest<null | undefined>(DEVICES_PATH, {
    method: "PUT",
    body: { expo_push_token: token, platform: "ios" },
    redirectOnUnauthorized: false,
  });
}

/** A44. 없는 토큰이어도 204 */
export async function unregisterPushDevice(token: string): Promise<void> {
  await apiRequest<null | undefined>(DEVICES_PATH, {
    method: "DELETE",
    body: { expo_push_token: token },
    redirectOnUnauthorized: false,
  });
}

/** A45 */
export const getPushSettings = (signal?: AbortSignal) =>
  apiRequest<PushSettings>(SETTINGS_PATH, { signal, redirectOnUnauthorized: false, cacheMs: SETTINGS_CACHE_MS });

/** A46. 등록한 기기가 없으면 404 */
export const setHourlyReminder = (hourlyReminder: boolean) =>
  apiRequest<PushSettings>(SETTINGS_PATH, {
    method: "PATCH",
    body: { hourly_reminder: hourlyReminder },
    redirectOnUnauthorized: false,
  });
