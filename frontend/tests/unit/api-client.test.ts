import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ token: null as string | null, version: 0, cleared: 0 }));
vi.mock("@/lib/session", () => ({
  getSessionToken: () => session.token,
  getSessionVersion: () => session.version,
  clearSession: () => {
    session.cleared += 1;
    session.token = null;
  },
}));

import { apiRequest, onUnauthorized, peekApiCache, REQUEST_TIMEOUT_MS, UPLOAD_TIMEOUT_MS } from "@/lib/api/client";
import { clearApiCache } from "@/lib/api/cache";
import { ApiError } from "@/lib/api/errors";
import { defineMock, resetMocks } from "@/lib/api/mock";
import { getConsentStatus, setConsentStatus } from "@/lib/consent";

const fetchMock = vi.fn<typeof fetch>();

function respond(status: number, body: unknown = {}) {
  fetchMock.mockResolvedValueOnce(
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

async function kindOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "ok";
  } catch (error) {
    return error instanceof ApiError ? error.kind : "other";
  }
}

beforeEach(() => {
  session.token = null;
  session.version = 0;
  session.cleared = 0;
  setConsentStatus("unknown");
  fetchMock.mockReset();
  clearApiCache();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "https://api.example.com");
  vi.stubEnv("NEXT_PUBLIC_API_MODE", "live");
  resetMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("토큰", () => {
  it("로그인 전에는 Authorization 없이 부른다", async () => {
    respond(200, { ok: true });
    await apiRequest("/api/v1/categories");
    const headers = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  it("토큰이 있으면 Bearer 로 붙인다", async () => {
    session.token = "tok";
    respond(200, { ok: true });
    await apiRequest("/api/v1/users/me");
    const headers = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer tok");
  });

  it("쿼리와 본문을 보낸다", async () => {
    respond(200, {});
    await apiRequest("/api/v1/stores", { query: { lat: 37.5, categories: ["cafe", "bakery"], skip: null } });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://api.example.com/api/v1/stores?lat=37.5&categories=cafe&categories=bakery",
    );

    respond(201, { id: "d1" });
    await apiRequest("/api/v1/diagnoses", { method: "POST", body: { a: 1 } });
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe('{"a":1}');
  });
});

describe("본문", () => {
  it("multipart 는 그대로 보내고 JSON Content-Type 을 붙이지 않는다", async () => {
    respond(202, { id: "ct_1" });
    const form = new FormData();
    form.append("consented", "true");
    await apiRequest("/api/v1/diagnoses/d1/contracts", { method: "POST", body: form });
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.body).toBe(form);
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
  });

  it("204 의 빈 본문을 처리한다", async () => {
    respond(204);
    await expect(apiRequest("/api/v1/auth/logout", { method: "POST" })).resolves.toBeUndefined();
  });
});

describe("오류 구분", () => {
  it("401·404·409·422·서버·네트워크를 구분한다", async () => {
    const cases: [number, string][] = [
      [401, "unauthorized"],
      [404, "not_found"],
      [409, "conflict"],
      [422, "validation"],
      [500, "server"],
    ];
    for (const [status, kind] of cases) {
      respond(status);
      expect(await kindOf(apiRequest("/x"))).toBe(kind);
    }
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await kindOf(apiRequest("/x"))).toBe("network");
  });

  it("오류 본문의 code 를 넘긴다", async () => {
    respond(400, { detail: "서울 밖입니다", code: "out_of_service_area" });
    const error = await apiRequest("/api/v1/stores").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("out_of_service_area");
    expect((error as ApiError).kind).toBe("validation");
  });

  it("413·415 는 입력 오류로 본다", async () => {
    respond(413);
    expect(await kindOf(apiRequest("/x"))).toBe("validation");
    respond(415);
    expect(await kindOf(apiRequest("/x"))).toBe("validation");
  });

  it("401 이면 토큰을 지우고 알린다", async () => {
    session.token = "tok";
    const handler = vi.fn();
    const off = onUnauthorized(handler);
    respond(401);
    await kindOf(apiRequest("/api/v1/users/me"));
    expect(session.cleared).toBe(1);
    expect(handler).toHaveBeenCalledTimes(1);
    off();
  });

  it("A 요청의 늦은 401은 새 B 세션을 지우거나 로그인 화면으로 보내지 않는다", async () => {
    session.token = "a";
    let finish: (response: Response) => void = () => {};
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const handler = vi.fn();
    const off = onUnauthorized(handler);
    const oldRequest = apiRequest("/api/v1/checklist-record");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    session.token = "b";
    finish(new Response("{}", { status: 401 }));

    expect(await kindOf(oldRequest)).toBe("unauthorized");
    expect(session.token).toBe("b");
    expect(session.cleared).toBe(0);
    expect(handler).not.toHaveBeenCalled();
    off();
  });

  it("토큰 없이 시작한 요청의 늦은 401도 새 로그인을 지우지 않는다", async () => {
    let finish: (response: Response) => void = () => {};
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const oldRequest = apiRequest("/api/v1/users/me");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    session.token = "b";
    finish(new Response("{}", { status: 401 }));

    expect(await kindOf(oldRequest)).toBe("unauthorized");
    expect(session.token).toBe("b");
    expect(session.cleared).toBe(0);
  });

  it("A 요청의 늦은 약관 403은 B의 확인된 동의를 다시 미동의로 바꾸지 않는다", async () => {
    session.token = "a";
    session.version = 1;
    let finish: (response: Response) => void = () => {};
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const oldRequest = apiRequest("/api/v1/users/me");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    session.token = "b";
    session.version = 2;
    setConsentStatus("agreed");
    finish(new Response(JSON.stringify({ code: "terms_not_agreed" }), { status: 403 }));

    expect(await kindOf(oldRequest)).toBe("not_found");
    expect(getConsentStatus()).toBe("agreed");
  });

  it("redirectOnUnauthorized: false 면 토큰만 지우고 로그인으로 보내지 않는다", async () => {
    session.token = "tok";
    const handler = vi.fn();
    const off = onUnauthorized(handler);
    respond(401);
    expect(await kindOf(apiRequest("/api/v1/auth/logout", { method: "POST", redirectOnUnauthorized: false }))).toBe(
      "unauthorized",
    );
    expect(session.cleared).toBe(1);
    expect(handler).not.toHaveBeenCalled();
    off();
  });

  it("다른 오류에서는 토큰을 지우지 않는다", async () => {
    session.token = "tok";
    respond(500);
    await kindOf(apiRequest("/x"));
    expect(session.cleared).toBe(0);
  });
});

describe("예시 응답", () => {
  it("예시 모드에서는 등록된 예시 응답을 돌려주고 서버를 부르지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "mock");
    defineMock("GET", "/api/v1/contracts/{id}", ({ path }) => ({ path }));
    await expect(apiRequest("/api/v1/contracts/ct_1")).resolves.toEqual({ path: "/api/v1/contracts/ct_1" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("예시 응답이 없는 주소는 실제 서버로 보낸다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "mock");
    respond(200, { status: "ok" });
    await apiRequest("/health");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("live 모드에서는 예시 응답을 쓰지 않는다", async () => {
    defineMock("GET", "/health", () => ({ mocked: true }));
    respond(200, { status: "ok" });
    await expect(apiRequest("/health")).resolves.toEqual({ status: "ok" });
  });

  it("로그인만 live 면 로그인·계정 API는 실제 서버로, 나머지는 예시 응답을 쓴다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "mock");
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
    defineMock("GET", "/api/v1/users/me", () => ({ mocked: true }));
    defineMock("POST", "/api/v1/auth/token", () => ({ mocked: true }));
    defineMock("GET", "/api/v1/stores", () => ({ mocked: true }));
    respond(200, { id: "u1" });
    respond(200, { token: "t" });
    await expect(apiRequest("/api/v1/users/me")).resolves.toEqual({ id: "u1" });
    await expect(apiRequest("/api/v1/auth/token", { method: "POST", body: {} })).resolves.toEqual({ token: "t" });
    await expect(apiRequest("/api/v1/stores")).resolves.toEqual({ mocked: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("진단만 live 면 진단 API(A09~A13)는 실제 서버로, 나머지는 예시 응답을 쓴다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "mock");
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
    vi.stubEnv("NEXT_PUBLIC_DIAGNOSIS_MODE", "live");
    defineMock("POST", "/api/v1/diagnoses", () => ({ mocked: true }));
    defineMock("GET", "/api/v1/diagnoses/{id}", () => ({ mocked: true }));
    defineMock("POST", "/api/v1/diagnoses/{id}/simulations", () => ({ mocked: true }));
    defineMock("GET", "/api/v1/contracts", () => ({ mocked: true }));
    respond(201, { id: "d1" });
    respond(200, { id: "d1" });
    respond(201, { id: "s1" });
    await expect(apiRequest("/api/v1/diagnoses", { method: "POST", body: {} })).resolves.toEqual({ id: "d1" });
    await expect(apiRequest("/api/v1/diagnoses/d1")).resolves.toEqual({ id: "d1" });
    await expect(apiRequest("/api/v1/diagnoses/d1/simulations", { method: "POST", body: {} })).resolves.toEqual({
      id: "s1",
    });
    await expect(apiRequest("/api/v1/contracts")).resolves.toEqual({ mocked: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("진단 설정이 없으면 진단 API도 예시 응답을 쓴다 (SCRUM-216 동작 유지)", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "mock");
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
    defineMock("POST", "/api/v1/diagnoses", () => ({ mocked: true }));
    await expect(apiRequest("/api/v1/diagnoses", { method: "POST", body: {} })).resolves.toEqual({ mocked: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("API_MODE 가 live 면 AUTH_MODE 와 상관없이 예시 응답을 쓰지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "mock");
    defineMock("GET", "/api/v1/users/me", () => ({ mocked: true }));
    respond(200, { id: "u1" });
    await expect(apiRequest("/api/v1/users/me")).resolves.toEqual({ id: "u1" });
  });

  it("예시 응답에서도 401 이면 토큰을 지운다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "mock");
    session.token = "tok";
    defineMock("GET", "/api/v1/users/me", () => {
      throw new ApiError("unauthorized", 401);
    });
    expect(await kindOf(apiRequest("/api/v1/users/me"))).toBe("unauthorized");
    expect(session.cleared).toBe(1);
  });
});

/** 서버가 응답하지 않는 상황: 받은 signal 이 중단되면(이미 중단된 채 받아도) fetch 처럼 그 이유로 거부한다 */
function hangUntilAborted() {
  fetchMock.mockImplementationOnce(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) return reject(signal.reason);
        signal?.addEventListener("abort", () => reject(signal.reason));
      }),
  );
}

describe("응답 시간 제한 (SCRUM-361)", () => {
  it("기본 15초, 업로드는 60초를 넘기지 않는다", () => {
    expect(REQUEST_TIMEOUT_MS).toBe(15_000);
    expect(UPLOAD_TIMEOUT_MS).toBe(60_000);
  });

  it("시간 제한을 정하지 않으면 15초로 건다", async () => {
    const spy = vi.spyOn(AbortSignal, "timeout");
    respond(200, {});
    await apiRequest("/x");
    expect(spy).toHaveBeenCalledWith(15_000);
    spy.mockRestore();
  });

  it("timeoutMs 로 호출마다 바꿀 수 있다", async () => {
    const spy = vi.spyOn(AbortSignal, "timeout");
    respond(202, {});
    await apiRequest("/x", { method: "POST", timeoutMs: UPLOAD_TIMEOUT_MS });
    expect(spy).toHaveBeenCalledWith(60_000);
    spy.mockRestore();
  });

  it("시간 안에 응답이 없으면 network 오류로 바꾼다", async () => {
    hangUntilAborted();
    expect(await kindOf(apiRequest("/x", { timeoutMs: 20 }))).toBe("network");
  });

  it("본문을 받는 중에 시간 제한이 지나도 network 오류다", async () => {
    // 헤더는 왔지만 본문을 읽는 도중 시간 제한으로 중단된 상황
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.reject(new DOMException("signal timed out", "TimeoutError")),
    } as unknown as Response);
    expect(await kindOf(apiRequest("/x"))).toBe("network");
  });

  it("부른 쪽이 취소한 요청은 오류 안내가 되지 않고 AbortError 로 남는다", async () => {
    hangUntilAborted();
    const controller = new AbortController();
    const pending = apiRequest("/x", { signal: controller.signal }).catch((e: unknown) => e);
    controller.abort();
    const error = await pending;
    expect(error).not.toBeInstanceOf(ApiError);
    expect((error as DOMException).name).toBe("AbortError");
  });

  it("제때 온 응답은 그대로 돌려준다", async () => {
    respond(200, { ok: true });
    await expect(apiRequest("/x", { timeoutMs: 1_000 })).resolves.toEqual({ ok: true });
  });
});

describe("조회 캐시 (SCRUM-380)", () => {
  const PATH = "/api/v1/users/me";

  it("유효 시간 안에는 같은 조회를 다시 부르지 않는다", async () => {
    session.token = "t1";
    respond(200, { name: "a" });

    expect(await apiRequest(PATH, { cacheMs: 60_000 })).toEqual({ name: "a" });
    expect(await apiRequest(PATH, { cacheMs: 60_000 })).toEqual({ name: "a" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("cacheMs 가 없으면 매번 부른다", async () => {
    respond(200, { n: 1 });
    respond(200, { n: 2 });

    await apiRequest(PATH);
    expect(await apiRequest(PATH)).toEqual({ n: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("유효 시간이 지나면 다시 부른다", async () => {
    vi.useFakeTimers();
    try {
      respond(200, { n: 1 });
      respond(200, { n: 2 });

      await apiRequest(PATH, { cacheMs: 1000 });
      vi.advanceTimersByTime(1500);

      expect(await apiRequest(PATH, { cacheMs: 1000 })).toEqual({ n: 2 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("쿼리가 다르면 다른 응답이다", async () => {
    respond(200, { page: 1 });
    respond(200, { page: 2 });

    await apiRequest("/api/v1/contracts", { query: { limit: 3 }, cacheMs: 60_000 });
    const other = await apiRequest("/api/v1/contracts", { query: { limit: 20 }, cacheMs: 60_000 });

    expect(other).toEqual({ page: 2 });
  });

  it("내용을 바꾸는 요청이 끝나면 저장해 둔 응답을 비운다", async () => {
    respond(200, { n: 1 });
    respond(204);
    respond(200, { n: 2 });

    await apiRequest(PATH, { cacheMs: 60_000 });
    await apiRequest("/api/v1/contracts", { method: "POST", body: {} });

    expect(peekApiCache(PATH)).toBeUndefined();
    expect(await apiRequest(PATH, { cacheMs: 60_000 })).toEqual({ n: 2 });
  });

  it("다른 계정의 응답을 돌려주지 않는다", async () => {
    session.token = "user-a";
    respond(200, { who: "a" });
    respond(200, { who: "b" });

    await apiRequest(PATH, { cacheMs: 60_000 });
    session.token = "user-b";

    expect(peekApiCache(PATH)).toBeUndefined();
    expect(await apiRequest(PATH, { cacheMs: 60_000 })).toEqual({ who: "b" });
  });

  it("실패한 응답은 저장하지 않는다", async () => {
    respond(500);
    respond(200, { ok: true });

    await kindOf(apiRequest(PATH, { cacheMs: 60_000 }));

    expect(await apiRequest(PATH, { cacheMs: 60_000 })).toEqual({ ok: true });
  });

  it("조회 도중 비워졌다면 늦게 온 응답은 저장하지 않는다", async () => {
    let release: (response: Response) => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (release = resolve)));
    respond(204);

    const pending = apiRequest(PATH, { cacheMs: 60_000 });
    await apiRequest("/api/v1/contracts", { method: "POST", body: {} });
    release(new Response(JSON.stringify({ stale: true }), { status: 200 }));
    await pending;

    expect(peekApiCache(PATH)).toBeUndefined();
  });

  it("401 이면 저장해 둔 응답도 비운다", async () => {
    session.token = "t1";
    respond(200, { n: 1 });
    await apiRequest(PATH, { cacheMs: 60_000 });
    respond(401);
    await kindOf(apiRequest("/api/v1/diagnoses", { redirectOnUnauthorized: false }));

    session.token = "t1";
    expect(peekApiCache(PATH)).toBeUndefined();
  });
});
