import { afterEach, describe, expect, it, vi } from "vitest";

import {
  consentGateView,
  getConsentStatus,
  notifyTermsNotAgreed,
  setConsentStatus,
  subscribeConsent,
  toggleAll,
} from "@/lib/consent";
import { saveSession, type SessionStorageLike } from "@/lib/session";

function memoryStorage(): SessionStorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  setConsentStatus("unknown");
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

  it("로그인 없이 여는 예시 화면도 미동의 사용자에게는 그리지 않는다 (SCRUM-325)", () => {
    for (const path of ["/contract", "/diagnose/preview"]) {
      expect(consentGateView("logged_in", "needed", path)).toEqual({ sheet: true, holdProtected: true });
      expect(consentGateView("logged_out", "needed", path)).toEqual({ sheet: false, holdProtected: false });
    }
  });

  it("확인에 실패하면 다시 시도 창을 띄운다", () => {
    expect(consentGateView("logged_in", "error", "/").sheet).toBe(true);
  });

  it("로그인·콜백 화면에서는 창을 띄우지 않는다", () => {
    for (const path of ["/login", "/login.html", "/auth/callback"]) {
      expect(consentGateView("logged_in", "needed", path).sheet).toBe(false);
    }
  });

  it("없앤 약관 경로(/terms, /privacy)는 더 이상 예외가 아니다 (SCRUM-173)", () => {
    for (const path of ["/terms", "/privacy", "/privacy.html"]) {
      expect(consentGateView("logged_in", "needed", path).sheet).toBe(true);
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

describe("계정 전환과 약관 상태", () => {
  it("A의 동의 확인을 B 계정의 확인으로 재사용하지 않는다", () => {
    const storage = memoryStorage();
    vi.stubGlobal("window", { localStorage: storage, sessionStorage: memoryStorage(), dispatchEvent: vi.fn() });
    saveSession({ token: "a", expires_at: "2030-01-01T00:00:00Z" });
    setConsentStatus("agreed");

    saveSession({ token: "b", expires_at: "2030-01-01T00:00:00Z" });
    expect(getConsentStatus()).toBe("unknown");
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
