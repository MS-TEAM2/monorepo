/**
 * 로그인 직후 약관 동의 단계 (Jira SCRUM-211, Notion API 명세서 A28·A34, 기획 M10 R8).
 * 신규 가입자와 약관 버전이 바뀐 사용자만 A28 의 terms_agreed 가 false 다. 이때 동의 창을 띄우고,
 * 동의하기 전에는 보호 화면을 그리지 않는다. 서버도 403 terms_not_agreed 로 막는다.
 */

import type { SessionStatus, SessionStorageLike } from "@/lib/session";
import { isProtectedPath } from "@/lib/return-to";

export type ConsentStatus = "unknown" | "checking" | "agreed" | "needed" | "error";

/**
 * A28 응답의 terms_agreed 를 읽는다. 명시적으로 false 일 때만 동의가 필요하다.
 * openapi.yaml 에 terms_agreed 가 들어오기 전(SCRUM-209)의 서버는 이 필드를 주지 않으므로 동의한 것으로 본다.
 */
export function readTermsAgreed(me: object): boolean {
  return !("terms_agreed" in me && me.terms_agreed === false);
}

/** 약관 문서와 로그인 화면은 동의 창 없이 볼 수 있어야 한다 */
const CONSENT_FREE_PATHS = ["/terms", "/privacy", "/login", "/auth"] as const;

function isConsentFreePath(pathname: string): boolean {
  const path = pathname.replace(/\.html$/, "").replace(/\/+$/, "") || "/";
  return CONSENT_FREE_PATHS.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

export type ConsentGateView = {
  /** 동의 창(또는 확인 실패 안내)을 띄운다 */
  sheet: boolean;
  /** 보호 화면 대신 확인 중 안내를 그린다 */
  holdProtected: boolean;
};

export function consentGateView(session: SessionStatus, status: ConsentStatus, pathname: string): ConsentGateView {
  if (session !== "logged_in" || status === "agreed") return { sheet: false, holdProtected: false };
  const free = isConsentFreePath(pathname);
  return {
    sheet: !free && (status === "needed" || status === "error"),
    holdProtected: isProtectedPath(pathname),
  };
}

/** 모두 동의: 둘 다 체크돼 있으면 해제, 아니면 모두 체크 */
export function toggleAll(items: { terms: boolean; age: boolean }): { terms: boolean; age: boolean } {
  const next = !(items.terms && items.age);
  return { terms: next, age: next };
}

// ---- 이 탭에서 확인한 결과 ----

/** 같은 탭에서 화면을 옮길 때마다 A28 을 다시 부르지 않도록 동의한 버전을 기억한다. 로그아웃하면 지운다 */
const AGREED_STORAGE_KEY = "jcs.consent.agreed.v1";

function defaultStorage(): SessionStorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

type StorageOption = { storage?: SessionStorageLike | null };

export function rememberConsent(version: string, { storage = defaultStorage() }: StorageOption = {}): void {
  try {
    storage?.setItem(AGREED_STORAGE_KEY, version);
  } catch {
    // 기억하지 못하면 다음 화면에서 다시 확인한다
  }
}

export function hasRememberedConsent(version: string, { storage = defaultStorage() }: StorageOption = {}): boolean {
  try {
    return storage?.getItem(AGREED_STORAGE_KEY) === version;
  } catch {
    return false;
  }
}

export function forgetConsent({ storage = defaultStorage() }: StorageOption = {}): void {
  try {
    storage?.removeItem(AGREED_STORAGE_KEY);
  } catch {
    // 지우지 못해도 다음 로그인에서 다시 확인한다
  }
}

// ---- 화면이 함께 읽는 동의 상태 ----

type Listener = () => void;
const listeners = new Set<Listener>();
let current: ConsentStatus = "unknown";

export function getConsentStatus(): ConsentStatus {
  return current;
}

export function setConsentStatus(status: ConsentStatus): void {
  if (current === status) return;
  current = status;
  listeners.forEach((listener) => listener());
}

export function subscribeConsent(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** API 가 403 terms_not_agreed 를 주면 API 클라이언트가 부른다. 기억을 지우고 동의 창을 다시 띄운다 */
export function notifyTermsNotAgreed(): void {
  forgetConsent();
  setConsentStatus("needed");
}
