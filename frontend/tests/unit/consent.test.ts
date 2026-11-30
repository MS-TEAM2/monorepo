import { afterEach, describe, expect, it } from "vitest";

import {
  consentGateView,
  forgetConsent,
  getConsentStatus,
  hasRememberedConsent,
  notifyTermsNotAgreed,
  readTermsAgreed,
  rememberConsent,
  setConsentStatus,
  subscribeConsent,
  toggleAll,
} from "@/lib/consent";
import type { SessionStorageLike } from "@/lib/session";

function memoryStorage(): SessionStorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

afterEach(() => setConsentStatus("unknown"));

describe("A28 terms_agreed 읽기 (SCRUM-211)", () => {
  it("terms_agreed 가 false 일 때만 동의가 필요하다", () => {
    expect(readTermsAgreed({ terms_agreed: false })).toBe(false);
    expect(readTermsAgreed({ terms_agreed: true })).toBe(true);
  });

  it("필드가 없는 응답(명세 반영 전 서버)은 동의한 것으로 본다", () => {
    expect(readTermsAgreed({ id: "u1" })).toBe(true);
  });
});

describe("동의 창과 보호 화면 (기획 M10 R8)", () => {
  it("로그아웃 상태나 동의한 사용자는 막지 않는다", () => {
    expect(consentGateView("logged_out", "needed", "/diagnose")).toEqual({ sheet: false, holdProtected: false });
    expect(consentGateView("logged_in", "agreed", "/diagnose")).toEqual({ sheet: false, holdProtected: false });
  });

  it("동의가 필요하면 창을 띄우고 보호 화면은 그리지 않는다", () => {
    expect(consentGateView("logged_in", "needed", "/diagnose")).toEqual({ sheet: true, holdProtected: true });
    expect(consentGateView("logged_in", "needed", "/")).toEqual({ sheet: true, holdProtected: false });
  });

  it("확인 중에는 창 없이 보호 화면만 잠시 막는다", () => {
    expect(consentGateView("logged_in", "checking", "/contract")).toEqual({ sheet: false, holdProtected: true });
    expect(consentGateView("logged_in", "checking", "/")).toEqual({ sheet: false, holdProtected: false });
  });

  it("확인에 실패하면 다시 시도 창을 띄운다", () => {
    expect(consentGateView("logged_in", "error", "/").sheet).toBe(true);
  });

  it("약관 문서와 로그인 화면에서는 창을 띄우지 않아 약관을 읽을 수 있다", () => {
    for (const path of ["/terms", "/privacy", "/privacy.html", "/login", "/auth/callback"]) {
      expect(consentGateView("logged_in", "needed", path).sheet).toBe(false);
    }
  });
});

describe("모두 동의", () => {
  it("하나라도 비어 있으면 모두 체크하고, 모두 체크돼 있으면 모두 해제한다", () => {
    expect(toggleAll({ terms: false, age: false })).toEqual({ terms: true, age: true });
    expect(toggleAll({ terms: true, age: false })).toEqual({ terms: true, age: true });
    expect(toggleAll({ terms: true, age: true })).toEqual({ terms: false, age: false });
  });
});

describe("이 탭의 동의 기억", () => {
  it("같은 버전만 기억으로 인정하고 지우면 다시 확인한다", () => {
    const storage = memoryStorage();
    expect(hasRememberedConsent("v1", { storage })).toBe(false);
    rememberConsent("v1", { storage });
    expect(hasRememberedConsent("v1", { storage })).toBe(true);
    expect(hasRememberedConsent("v2", { storage })).toBe(false);
    forgetConsent({ storage });
    expect(hasRememberedConsent("v1", { storage })).toBe(false);
  });

  it("저장소를 못 쓰면 기억하지 않는다", () => {
    rememberConsent("v1", { storage: null });
    expect(hasRememberedConsent("v1", { storage: null })).toBe(false);
  });
});

describe("403 terms_not_agreed", () => {
  it("동의 상태를 needed 로 바꾸고 화면에 알린다", () => {
    setConsentStatus("agreed");
    let calls = 0;
    const stop = subscribeConsent(() => calls++);
    notifyTermsNotAgreed();
    expect(getConsentStatus()).toBe("needed");
    expect(calls).toBe(1);
    stop();
  });
});
