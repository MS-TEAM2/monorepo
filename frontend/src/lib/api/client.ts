import { apiCacheGeneration, apiCacheKey, clearApiCache, readApiCache, storeApiCache } from "./cache";
import { ApiError, errorKindFromStatus } from "./errors";
import { findMock, MOCK_DELAY_MS, usesMock, type HttpMethod } from "./mock";
import type { components } from "./schema";
import { notifyTermsNotAgreed } from "@/lib/consent";
import { clearSession, getSessionToken } from "@/lib/session";
// 예시 응답 등록 (실제 데이터 구축 전). 어떤 주소에 쓸지는 usesMock 이 정한다
import "@/lib/mock";

// 타입은 docs/api/openapi.yaml 에서 생성한다: pnpm --filter frontend gen:api
export type Health = components["schemas"]["HealthResponse"];
export type PredictRequest = components["schemas"]["PredictRequest"];
export type PredictResponse = components["schemas"]["PredictResponse"];

/**
 * 배포 환경은 NEXT_PUBLIC_API_BASE_URL 을 쓴다.
 * 없으면 개발 중으로 보고, 페이지를 연 호스트의 8000 포트를 쓴다.
 * (휴대폰 앱이 PC의 192.168.x.x:3000 을 열면 API 도 192.168.x.x:8000 으로 간다)
 */
export function apiBaseUrl(): string {
  if (process.env.NEXT_PUBLIC_API_BASE_URL) return process.env.NEXT_PUBLIC_API_BASE_URL;
  const host = typeof window === "undefined" ? "localhost" : window.location.hostname;
  return `http://${host}:8000`;
}

const TERMS_NOT_AGREED = "terms_not_agreed";

/** 응답이 이 시간 안에 끝나지 않으면 network 오류로 본다 (SCRUM-361). 서버가 멈춰도 화면이 끝없이 기다리지 않게 한다 */
export const REQUEST_TIMEOUT_MS = 15_000;
/** 계약서 사진·PDF 업로드는 최대 20MB 라 모바일망에서는 15초를 넘길 수 있어 따로 길게 둔다 */
export const UPLOAD_TIMEOUT_MS = 60_000;

type UnauthorizedHandler = () => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

/**
 * 현재 세션의 요청이 401 을 받으면 토큰을 지운 뒤 이 함수를 부른다. 원래 화면을 기억하고 로그인으로 보내는 일은
 * 로그인 접근 제한(SCRUM-179)이 등록한다. 해제 함수를 돌려준다.
 */
export function onUnauthorized(handler: UnauthorizedHandler): () => void {
  unauthorizedHandler = handler;
  return () => {
    if (unauthorizedHandler === handler) unauthorizedHandler = null;
  };
}

export type RequestOptions = {
  method?: HttpMethod;
  query?: Record<string, string | number | boolean | readonly (string | number)[] | null | undefined>;
  body?: unknown;
  signal?: AbortSignal;
  /**
   * 현재 세션의 요청이 401 이면 토큰을 지운다. false 면 로그인 화면으로 보내지 않는다(onUnauthorized 를 부르지 않는다).
   * 공개 화면의 계정 영역(A28)과 로그아웃·탈퇴(A29·A30)처럼 401 이 "이미 로그아웃됨"인 경우에 쓴다.
   */
  redirectOnUnauthorized?: boolean;
  /** 페이지를 닫거나 숨길 때 보내는 요청. 페이지가 내려가도 브라우저가 끝까지 보낸다(본문 64KB 이하) */
  keepalive?: boolean;
  /** 이 시간(ms) 안에 응답이 끝나지 않으면 network 오류. 기본 REQUEST_TIMEOUT_MS */
  timeoutMs?: number;
  /**
   * 조회(GET)만. 이 시간(ms) 안에 받은 같은 요청의 응답이 있으면 다시 부르지 않고 그 응답을 돌려준다 (SCRUM-380).
   * 내용을 바꾸는 요청이 하나라도 끝나면 저장해 둔 응답이 모두 비워진다.
   */
  cacheMs?: number;
};

function toSearchParams(query: RequestOptions["query"]): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) value.forEach((item) => params.append(key, String(item)));
    else params.set(key, String(value));
  }
  return params;
}

/** 오류 본문 `{ detail, code }` 의 code. 본문이 없거나 JSON 이 아니면 null */
async function readErrorCode(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json();
    return typeof body === "object" && body !== null && "code" in body && typeof body.code === "string"
      ? body.code
      : null;
  } catch {
    return null;
  }
}

function handleUnauthorized(requestToken: string | null, redirect = true): void {
  if (getSessionToken() !== requestToken) return;
  clearSession();
  clearApiCache();
  if (redirect) unauthorizedHandler?.();
}

async function fromMock<T>(
  method: HttpMethod,
  path: string,
  query: URLSearchParams,
  body: unknown,
  token: string | null,
  redirect: boolean,
): Promise<T | undefined> {
  const handler = usesMock(path) ? findMock(method, path) : null;
  if (!handler) return undefined;
  await new Promise((resolve) => setTimeout(resolve, MOCK_DELAY_MS));
  try {
    return handler({ method, path, query, body, authenticated: token !== null }) as T;
  } catch (error) {
    if (error instanceof ApiError && error.kind === "unauthorized") handleUnauthorized(token, redirect);
    if (error instanceof ApiError && error.code === TERMS_NOT_AGREED && getSessionToken() === token)
      notifyTermsNotAgreed();
    throw error;
  }
}

/**
 * 모든 API 호출이 거치는 공통 요청 함수 (스펙 R3·R4·R5).
 * - 세션 토큰이 있을 때만 Authorization 을 붙인다. 로그인 전에는 토큰 없이 공개 API를 부른다.
 * - 실패하면 ApiError(kind: unauthorized·not_found·conflict·validation·network·server)를 던진다.
 * - 현재 세션의 요청이 401 이면 토큰을 지우고 onUnauthorized 로 알린다.
 * - 예시 응답이 등록된 주소는 예시 응답을 돌려준다(lib/api/mock.ts).
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  // 내용을 바꾸는 요청은 끝나면(실패해도) 저장해 둔 조회 응답을 모두 비운다
  if (method !== "GET") {
    try {
      return await performRequest<T>(path, options);
    } finally {
      clearApiCache();
    }
  }
  if (!options.cacheMs) return performRequest<T>(path, options);

  const key = apiCacheKey(getSessionToken(), path, toSearchParams(options.query).toString());
  const hit = readApiCache(key);
  if (hit && hit.ageMs < options.cacheMs) return hit.data as T;
  const startedAt = apiCacheGeneration();
  const data = await performRequest<T>(path, options);
  storeApiCache(key, data, startedAt);
  return data;
}

/**
 * 같은 조회를 이전에 받아 뒀다면 그 응답(오래됐어도)을 돌려준다. 화면이 처음 그릴 때 스켈레톤 대신 보여 주고,
 * 오래됐으면 이어서 `cacheMs` 가 있는 조회를 다시 불러 바꾼다.
 */
export function peekApiCache<T>(path: string, query?: RequestOptions["query"]): T | undefined {
  const hit = readApiCache(apiCacheKey(getSessionToken(), path, toSearchParams(query).toString()));
  return hit ? (hit.data as T) : undefined;
}

async function performRequest<T>(path: string, options: RequestOptions): Promise<T> {
  const method = options.method ?? "GET";
  const query = toSearchParams(options.query);
  const token = getSessionToken();

  const redirect = options.redirectOnUnauthorized ?? true;
  const mocked = await fromMock<T>(method, path, query, options.body, token, redirect);
  if (mocked !== undefined) return mocked;

  const search = query.toString();
  // multipart(FormData)는 브라우저가 경계값을 넣은 Content-Type 을 직접 붙인다 (API 명세 10장)
  const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined && !isFormData) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  // 부른 쪽이 취소한 것(화면 이동 등)과 시간 초과를 구분한다. 시간 초과만 network 오류로 바꾼다
  const timeout = AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const failed = (error: unknown): never => {
    if (options.signal?.aborted) throw error;
    throw new ApiError("network", null);
  };

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}${path}${search ? `?${search}` : ""}`, {
      method,
      headers,
      body:
        options.body === undefined ? undefined : isFormData ? (options.body as FormData) : JSON.stringify(options.body),
      signal,
      keepalive: options.keepalive,
    });
  } catch (error) {
    return failed(error);
  }

  if (!response.ok) {
    const kind = errorKindFromStatus(response.status);
    if (kind === "unauthorized") handleUnauthorized(token, redirect);
    const code = await readErrorCode(response);
    // 약관에 동의하지 않은 사용자: 동의 창을 다시 띄운다 (API 명세서 1장, A28)
    if (response.status === 403 && code === TERMS_NOT_AGREED && getSessionToken() === token) notifyTermsNotAgreed();
    throw new ApiError(kind, response.status, code);
  }
  if (response.status === 204) return undefined as T;
  // 본문을 받는 중에 시간이 지나도 같은 시간 제한이 적용된다
  try {
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof SyntaxError) throw error;
    return failed(error);
  }
}

export const getHealth = () => apiRequest<Health>("/health");

export const predict = (body: PredictRequest) =>
  apiRequest<PredictResponse>("/api/v1/predict", { method: "POST", body });
