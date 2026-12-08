import { afterEach, describe, expect, it, vi } from "vitest";

import { recordNavigation, resetNavHistory, resolveBack } from "@/lib/nav-history";
import { saveSession, SESSION_STORAGE_KEY, type SessionStorageLike } from "@/lib/session";
import { forgetAllTabPaths, rememberPath, resolveTabHref } from "@/lib/tab-memory";
import { subscribeTabSessionReset } from "@/lib/tab-session";
import {
  beginGlobalNavigation,
  forgetAllTabState,
  initialTabValue,
  stashTabValue,
  takeSavedScroll,
} from "@/lib/tab-state";

const EXPIRES_AT = "2030-01-01T00:00:00Z";

function sessionWindow() {
  const data = new Map<string, string>();
  const storage: SessionStorageLike = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
  const events = new EventTarget();
  vi.stubGlobal("window", {
    localStorage: storage,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
  });
  saveSession({ token: "account-a", expires_at: EXPIRES_AT });
  return { storage, events };
}

afterEach(() => {
  forgetAllTabPaths();
  forgetAllTabState();
  resetNavHistory();
  vi.unstubAllGlobals();
});

describe("계정 변경 시 탭 메모리", () => {
  it.each(["같은 탭", "다른 탭"])("%s에서 A→B로 바뀌면 A의 경로·파일·스크롤·이동 기록을 비운다", (source) => {
    const { storage, events } = sessionWindow();
    const stop = subscribeTabSessionReset();
    rememberPath("/contract/review", "?id=account-a");
    beginGlobalNavigation("/contract", 420);
    stashTabValue("contract.files", ["account-a-file"]);
    recordNavigation("/contract", false);
    recordNavigation("/contract/review", false);

    if (source === "같은 탭") {
      saveSession({ token: "account-b", expires_at: EXPIRES_AT });
    } else {
      storage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ token: "account-b", expiresAt: Date.parse(EXPIRES_AT) }));
      events.dispatchEvent(Object.assign(new Event("storage"), { key: SESSION_STORAGE_KEY }));
    }

    expect(resolveTabHref("/contract", "/explore")).toBe("/contract");
    beginGlobalNavigation(null, 0);
    expect(initialTabValue("contract.files", [])).toEqual([]);
    expect(takeSavedScroll("/contract")).toBeNull();
    expect(resolveBack()).toBe("fallback");
    stop();
  });

  it("같은 토큰을 다시 저장하면 진행 중인 탭 작업을 유지한다", () => {
    sessionWindow();
    const stop = subscribeTabSessionReset();
    rememberPath("/contract/review", "?id=account-a");
    beginGlobalNavigation(null, 0);
    stashTabValue("contract.files", ["account-a-file"]);

    saveSession({ token: "account-a", expires_at: "2031-01-01T00:00:00Z" });

    expect(resolveTabHref("/contract", "/explore")).toBe("/contract/review?id=account-a");
    expect(initialTabValue("contract.files", [])).toEqual(["account-a-file"]);
    stop();
  });
});
