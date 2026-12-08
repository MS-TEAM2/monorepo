import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { completeLogin, prepareLogin, type TokenRequest } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/errors";
import {
  base64UrlEncode,
  codeChallengeFor,
  createCodeVerifier,
  isLoginError,
  LOGIN_ERROR_COPY,
  LOGIN_ERRORS,
  loginHref,
  loginStartUrl,
  parseCallbackQuery,
  parseLoginError,
  storeVerifier,
  takeVerifier,
  VERIFIER_STORAGE_KEY,
} from "@/lib/auth";
import { PUSH_TOKEN_KEY } from "@/lib/push";
import { getSessionToken, saveSession, type SessionStorageLike } from "@/lib/session";

function memoryStorage(): SessionStorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

describe("PKCE", () => {
  it("RFC 7636 부록 B 예제와 같은 challenge 를 만든다", async () => {
    await expect(codeChallengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).resolves.toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("verifier 는 base64url 43자다", () => {
    const verifier = createCodeVerifier();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(createCodeVerifier()).not.toBe(verifier);
  });

  it("base64url 은 +, /, = 를 쓰지 않는다", () => {
    expect(base64UrlEncode(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe("-__-");
  });
});

describe("verifier 보관", () => {
  it("한 번 꺼내면 지워진다", () => {
    const storage = memoryStorage();
    expect(storeVerifier("v1", { storage })).toBe(true);
    expect(takeVerifier({ storage })).toBe("v1");
    expect(takeVerifier({ storage })).toBeNull();
    expect(storage.data.has(VERIFIER_STORAGE_KEY)).toBe(false);
  });

  it("저장소를 못 쓰면 시작하지 않는다", () => {
    expect(storeVerifier("v1", { storage: null })).toBe(false);
    expect(takeVerifier({ storage: null })).toBeNull();
  });
});

describe("로그인 시작 주소 (A26)", () => {
  it("웹 클라이언트와 challenge 를 붙이고, 약관 버전은 보내지 않는다(동의는 로그인 직후 A34)", () => {
    const url = new URL(loginStartUrl("kakao", { baseUrl: "https://api.example.com/", codeChallenge: "abc" }));
    expect(url.origin + url.pathname).toBe("https://api.example.com/api/v1/auth/kakao/start");
    expect(Object.fromEntries(url.searchParams)).toEqual({ client: "web", code_challenge: "abc" });
  });

  it("앱 클라이언트는 client=app 을 붙인다", () => {
    const url = new URL(
      loginStartUrl("google", {
        baseUrl: "https://api.example.com",
        codeChallenge: "abc",
        client: "app",
      }),
    );
    expect(url.searchParams.get("client")).toBe("app");
  });
});

describe("콜백 주소 읽기 (A27)", () => {
  const q = (s: string) => new URLSearchParams(s);

  it("code 를 읽는다", () => {
    expect(parseCallbackQuery(q("code=one-time"))).toEqual({ kind: "code", code: "one-time" });
  });

  it.each(["cancelled", "provider_error", "expired", "account_deleting", "terms_outdated", "invalid_request"])(
    "error=%s 를 그대로 전한다",
    (error) => {
      expect(parseCallbackQuery(q(`error=${error}&code=x`))).toEqual({ kind: "error", error });
    },
  );

  it("모르는 오류나 빈 주소는 provider_error 로 본다", () => {
    expect(parseCallbackQuery(q("error=weird"))).toEqual({ kind: "error", error: "provider_error" });
    expect(parseCallbackQuery(q(""))).toEqual({ kind: "error", error: "provider_error" });
  });

  it("로그인 화면 주소에 오류를 붙이고 다시 읽는다", () => {
    expect(loginHref()).toBe("/login");
    expect(loginHref("cancelled")).toBe("/login?error=cancelled");
    expect(parseLoginError(q("error=cancelled"))).toBe("cancelled");
    expect(parseLoginError(q("error=<script>"))).toBeNull();
  });

  it("모든 오류에 안내 문구가 있다", () => {
    LOGIN_ERRORS.forEach((error) => {
      expect(isLoginError(error)).toBe(true);
      expect(LOGIN_ERROR_COPY[error].title).not.toBe("");
    });
  });
});

describe("로그인 준비 (prepareLogin)", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { sessionStorage: memoryStorage(), location: { hostname: "localhost" } });
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "https://api.example.com");
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "mock");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("예시 모드에서는 공급자로 가지 않고 예시 콜백으로 간다", async () => {
    expect(await prepareLogin("google")).toMatch(/^\/auth\/callback\?code=/);
  });

  it("로그인만 live 면 실제 로그인 시작 주소(A26)로 간다", async () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
    const url = new URL((await prepareLogin("kakao")) ?? "");
    expect(url.origin + url.pathname).toBe("https://api.example.com/api/v1/auth/kakao/start");
    expect(url.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("코드 교환 (A01)", () => {
  const storage = memoryStorage();

  beforeEach(() => {
    storage.data.clear();
    vi.stubGlobal("window", {
      sessionStorage: storage,
      localStorage: storage,
      dispatchEvent: () => true,
      location: { hostname: "localhost" },
    });
    vi.stubGlobal("localStorage", storage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("verifier 와 함께 교환하고 세션을 보관한다", async () => {
    storeVerifier("the-verifier");
    const exchange = vi.fn(async (body: TokenRequest) => {
      expect(body).toEqual({ code: "c1", code_verifier: "the-verifier" });
      return { token: "tok", expires_at: new Date(Date.now() + 60_000).toISOString() };
    });
    await expect(completeLogin("c1", exchange)).resolves.toEqual({ ok: true });
    expect(getSessionToken()).toBe("tok");
    expect(takeVerifier()).toBeNull();
  });

  it("A에서 B로 바로 로그인하면 A 기기 해제(A44)를 마친 뒤 B 세션을 저장한다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "live");
    saveSession({ token: "account-a", expires_at: new Date(Date.now() + 60_000).toISOString() });
    storage.setItem(PUSH_TOKEN_KEY, "ExponentPushToken[test-account-a]");
    storeVerifier("v");
    let entered: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let finish: () => void = () => {};
    const fetchMock = vi.fn((_url: string, _options: RequestInit) => {
      entered();
      return new Promise<Response>((resolve) => {
        finish = () => resolve(new Response(null, { status: 204 }));
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const login = completeLogin("c1", async () => ({
      token: "account-b",
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    }));
    await started;
    expect(getSessionToken()).toBe("account-a");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(new Headers(fetchMock.mock.calls[0]?.[1].headers).get("Authorization")).toBe("Bearer account-a");

    finish();
    expect(await login).toEqual({ ok: true });
    expect(getSessionToken()).toBe("account-b");
    expect(storage.getItem(PUSH_TOKEN_KEY)).toBeNull();
  });

  it("verifier 가 없으면 교환하지 않고 만료로 안내한다", async () => {
    const exchange = vi.fn();
    await expect(completeLogin("c1", exchange)).resolves.toEqual({ ok: false, error: "expired" });
    expect(exchange).not.toHaveBeenCalled();
  });

  it("만료·재사용(400)은 만료로, 네트워크 오류는 교환 실패로 안내한다", async () => {
    storeVerifier("v");
    await expect(
      completeLogin("c1", () => Promise.reject(new ApiError("validation", 400, "invalid_grant"))),
    ).resolves.toEqual({ ok: false, error: "expired" });

    storeVerifier("v");
    await expect(
      completeLogin("c1", () => Promise.reject(new ApiError("conflict", 409, "account_deleting"))),
    ).resolves.toEqual({ ok: false, error: "account_deleting" });

    storeVerifier("v");
    await expect(completeLogin("c1", () => Promise.reject(new ApiError("network", null)))).resolves.toEqual({
      ok: false,
      error: "exchange_failed",
    });
    expect(getSessionToken()).toBeNull();
  });
});
