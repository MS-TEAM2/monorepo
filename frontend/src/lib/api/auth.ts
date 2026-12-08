import { apiBaseUrl, apiRequest } from "./client";
import { ApiError } from "./errors";
import { isAuthMockMode } from "./mock";
import type { components } from "./schema";
import {
  codeChallengeFor,
  createCodeVerifier,
  loginStartUrl,
  MOCK_LOGIN_CODE,
  storeVerifier,
  takeVerifier,
  type LoginError,
  type LoginProvider,
} from "@/lib/auth";
import { unregisterPush } from "@/lib/push";
import { getSessionToken, saveSession } from "@/lib/session";

export type TokenRequest = components["schemas"]["TokenRequest"];
export type TokenResponse = components["schemas"]["TokenResponse"];

/** A01 POST /api/v1/auth/token */
export const issueToken = (body: TokenRequest) =>
  apiRequest<TokenResponse>("/api/v1/auth/token", { method: "POST", body });

/**
 * 로그인을 시작할 주소를 만든다. verifier 를 이 탭에 보관하고 challenge 를 보낸다.
 * 예시 모드에서는 공급자로 갈 수 없으므로 콜백 화면으로 바로 간다. 저장소를 못 쓰면 null.
 */
export async function prepareLogin(provider: LoginProvider, client: "web" | "app" = "web"): Promise<string | null> {
  const verifier = createCodeVerifier();
  if (!storeVerifier(verifier)) return null;
  if (isAuthMockMode()) return `/auth/callback?${new URLSearchParams({ code: MOCK_LOGIN_CODE }).toString()}`;
  return loginStartUrl(provider, {
    baseUrl: apiBaseUrl(),
    codeChallenge: await codeChallengeFor(verifier),
    client,
  });
}

export type CompleteLoginResult = { ok: true } | { ok: false; error: LoginError };

/** 콜백에서 받은 1회용 코드를 세션 토큰으로 바꿔 보관한다 */
export async function completeLogin(
  code: string,
  exchange: (body: TokenRequest) => Promise<TokenResponse> = issueToken,
): Promise<CompleteLoginResult> {
  const verifier = takeVerifier();
  if (!verifier) return { ok: false, error: "expired" };
  try {
    const response = await exchange({ code, code_verifier: verifier });
    const previousToken = getSessionToken();
    // 새 계정은 약관 동의 전까지 기기 등록(A43)을 할 수 없다. 이전 계정의 푸시 소유권을 먼저 해제한다.
    if (
      previousToken &&
      response.token &&
      previousToken !== response.token &&
      Date.parse(response.expires_at) > Date.now()
    ) {
      await unregisterPush();
    }
    return saveSession(response) ? { ok: true } : { ok: false, error: "exchange_failed" };
  } catch (error) {
    // 409 account_deleting: 탈퇴 처리 중인 계정 (API 명세서 A01)
    if (error instanceof ApiError && error.kind === "conflict") return { ok: false, error: "account_deleting" };
    // 400 invalid_login_code(만료·재사용·verifier 불일치)·422 는 처음부터 다시 해야 한다
    if (error instanceof ApiError && error.kind === "validation") return { ok: false, error: "expired" };
    return { ok: false, error: "exchange_failed" };
  }
}
