import { ApiError } from "@/lib/api/errors";
import { defineMock } from "@/lib/api/mock";
import { TERMS_VERSION } from "@/lib/terms";

// A02: 로그인 필요. 예시로 원본 정리가 남아 202(삭제 처리 중)로 답한다
defineMock("DELETE", "/api/v1/users/me/data", ({ authenticated }) => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  return { status: "deleting" };
});

/**
 * 예시 계정의 약관 동의 버전. 이 브라우저에 남겨 처음 로그인은 신규 가입(동의 창),
 * 동의한 뒤 다시 로그인하면 기존 가입자(동의 창 없음)로 흉내 낸다. 탈퇴(A30)하면 지운다.
 */
const MOCK_AGREED_KEY = "jcs.mock.terms-agreed.v1";

function mockAgreedVersion(): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(MOCK_AGREED_KEY);
  } catch {
    return null;
  }
}

function setMockAgreedVersion(version: string | null): void {
  try {
    if (version === null) window.localStorage.removeItem(MOCK_AGREED_KEY);
    else window.localStorage.setItem(MOCK_AGREED_KEY, version);
  } catch {
    // 저장하지 못하면 다음 로그인도 신규 가입처럼 보인다
  }
}

function mockMe() {
  return {
    id: "00000000-0000-4000-8000-000000000010",
    provider: "kakao",
    terms_agreed: mockAgreedVersion() === TERMS_VERSION,
    created_at: "2026-11-25T00:00:00Z",
  };
}

// A28: 예시 계정. terms_agreed 는 Notion API 명세서 A28 기준(openapi.yaml 반영 전)
defineMock("GET", "/api/v1/users/me", ({ authenticated }) => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  return mockMe();
});

// A34: 현재 버전이 아니면 422 terms_outdated, 맞으면 동의를 기록하고 A28 과 같은 응답
defineMock("POST", "/api/v1/users/me/consent", ({ authenticated, body }) => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  const version = typeof body === "object" && body !== null && "terms_version" in body ? body.terms_version : undefined;
  if (version !== TERMS_VERSION) throw new ApiError("validation", 422, "terms_outdated");
  setMockAgreedVersion(TERMS_VERSION);
  return mockMe();
});

// A29: 204 는 본문이 없어 null 로 흉내 낸다
defineMock("POST", "/api/v1/auth/logout", ({ authenticated }) => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  return null;
});

// A30: 예시로 자료 정리가 남아 202(처리 중)로 답한다. 다음 로그인은 신규 가입처럼 보인다
defineMock("DELETE", "/api/v1/users/me", ({ authenticated }) => {
  if (!authenticated) throw new ApiError("unauthorized", 401, "unauthorized");
  setMockAgreedVersion(null);
  return { status: "deleting" };
});
