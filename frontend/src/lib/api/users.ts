import { apiRequest, peekApiCache } from "./client";
import { ApiError } from "./errors";
import type { components } from "./schema";
import { forgetPushToken, unregisterPush } from "@/lib/push";
import { clearSession, getSessionToken, getSessionVersion } from "@/lib/session";
import { TERMS_VERSION } from "@/lib/terms";

/**
 * A02 DELETE /api/v1/users/me/data (Notion API 명세서 3장). 로그인 필요.
 * 계정과 로그인은 유지하고 진단·계산·계약·저장한 자리·원본과 OCR 보관분을 지운다.
 * 202 응답 타입은 docs/api/openapi.yaml 에서 생성한 것이다.
 */
export type DeletingResponse = components["schemas"]["DeletingResponse"];

/** 204 는 본문이 없다(undefined). 예시 응답은 204 를 null 로 흉내 낸다 */
export type DeletionResponse = DeletingResponse | null | undefined;

/** 204: 바로 끝남, 202: 남은 삭제를 정리 작업이 이어서 함 */
export type DeletionOutcome = "done" | "deleting";

export function deletionOutcome(response: DeletionResponse): DeletionOutcome {
  return response?.status === "deleting" ? "deleting" : "done";
}

export async function deleteMyData(): Promise<DeletionOutcome> {
  const startedSession = getSessionVersion();
  const outcome = deletionOutcome(await apiRequest<DeletionResponse>("/api/v1/users/me/data", { method: "DELETE" }));
  // 서버가 푸시 토큰을 지웠으므로 이 기기의 기록도 비운다. 다음에 앱을 열면 허용된 경우 다시 등록한다
  if (startedSession === getSessionVersion()) forgetPushToken();
  return outcome;
}

// ---- 계정 (A28·A29·A30, openapi.yaml) ----

export type Me = components["schemas"]["MeResponse"];
export type LoginProviderName = Me["provider"];

export const PROVIDER_LABEL: Record<LoginProviderName, string> = { google: "구글", kakao: "카카오" };

const ME_PATH = "/api/v1/users/me";
const ME_CACHE_MS = 5 * 60_000;

/** A28 GET /api/v1/users/me. 공개 화면(S11)에서 부르므로 401 이어도 로그인 화면으로 보내지 않는다 */
export const getMe = (signal?: AbortSignal) =>
  apiRequest<Me>(ME_PATH, { signal, redirectOnUnauthorized: false, cacheMs: ME_CACHE_MS });

/** 이미 받아 둔 내 정보. 마이페이지를 다시 열 때 스켈레톤 없이 바로 보여 준다 (SCRUM-380) */
export const peekMe = () => peekApiCache<Me>(ME_PATH);

/**
 * A29 POST /api/v1/auth/logout. 이 기기의 로그인은 서버 응답과 관계없이 바로 끝낸다(스펙 R7).
 * 401 은 이미 끝난 세션이라 성공으로 본다. 서버가 확인하지 못했으면 serverConfirmed: false.
 */
export async function logout(
  request: () => Promise<unknown> = () =>
    apiRequest("/api/v1/auth/logout", { method: "POST", redirectOnUnauthorized: false }),
): Promise<{ serverConfirmed: boolean }> {
  const startedSession = getSessionVersion();
  try {
    // 로그아웃하면 서버가 이 기기를 알 수 없으므로, 푸시 토큰은 로그아웃하기 전에 지운다(실패해도 계속한다)
    await unregisterPush();
    // 푸시 해제를 기다리는 사이 계정이 바뀌었다면 새 계정의 토큰으로 로그아웃 요청을 보내지 않는다.
    if (startedSession !== getSessionVersion()) return { serverConfirmed: false };
    await request();
    return { serverConfirmed: true };
  } catch (error) {
    return { serverConfirmed: error instanceof ApiError && error.kind === "unauthorized" };
  } finally {
    if (startedSession === getSessionVersion()) clearSession();
  }
}

/**
 * A30 DELETE /api/v1/users/me. 204 완료, 202 처리 중.
 * 탈퇴를 접수하면 토큰이 막혀 다시 부르면 401 이다. 화면은 이를 탈퇴 접수 뒤의 정상 상태로 본다(API 명세서 A30).
 * 그 밖의 오류는 던지고 로그인을 유지한다.
 */
export async function withdraw(
  request: () => Promise<DeletionResponse> = () =>
    apiRequest<DeletionResponse>("/api/v1/users/me", { method: "DELETE", redirectOnUnauthorized: false }),
): Promise<DeletionOutcome> {
  const startedSession = getSessionVersion();
  const finishWithdrawal = () => {
    if (startedSession === getSessionVersion()) clearSession();
    // A30 의 401 로 공통 클라이언트가 이미 세션을 지웠을 때도 이 기기의 푸시 토큰을 정리한다.
    if (getSessionToken() === null) forgetPushToken();
  };
  try {
    const outcome = deletionOutcome(await request());
    finishWithdrawal();
    return outcome;
  } catch (error) {
    if (error instanceof ApiError && error.kind === "unauthorized") {
      finishWithdrawal();
      return "done";
    }
    throw error;
  }
}

// ---- 로그인 직후 약관 동의 (A28 terms_agreed, A34) ----

export type ConsentRequest = components["schemas"]["ConsentRequest"];

/** A28 의 terms_agreed. false 면 신규 가입이거나 약관 버전이 바뀐 사용자라 동의 창을 띄운다 (SCRUM-211) */
export async function fetchTermsAgreed(signal?: AbortSignal): Promise<boolean> {
  return (await getMe(signal)).terms_agreed;
}

/**
 * A34 POST /api/v1/users/me/consent. 약관·개인정보 처리방침·만 14세 이상 확인을 묶어 동의한다.
 * 422 terms_outdated 면 화면의 약관 버전이 서버의 현재 버전과 다르다. 200 은 A28 과 같은 응답이다.
 */
export const agreeTerms = (version: string = TERMS_VERSION) => {
  const body: ConsentRequest = { terms_version: version };
  return apiRequest<Me>("/api/v1/users/me/consent", { method: "POST", body });
};

/** A34 가 422 terms_outdated 를 줬는지 */
export function isTermsOutdated(error: unknown): boolean {
  return error instanceof ApiError && error.code === "terms_outdated";
}
