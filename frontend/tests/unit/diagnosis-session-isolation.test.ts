import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/diagnose" }));
vi.mock("@/lib/api/diagnoses", () => ({ createDiagnosis: vi.fn(), getDiagnosis: vi.fn() }));
vi.mock("@/lib/use-session", async () => ({
  useSessionVersion: (await import("@/lib/session")).getSessionVersion,
}));

import { StartupProvider, useStartup, type StartupState } from "@/components/screens/startup-provider";
import { createDiagnosis, getDiagnosis, type DiagnosisDetail } from "@/lib/api/diagnoses";
import { SAMPLE_DIAGNOSIS_DETAIL } from "@/lib/mock/diagnoses";
import { saveSession, type SessionStorageLike } from "@/lib/session";

function memoryStorage(): SessionStorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

function captureStartup(): StartupState {
  let captured: StartupState | null = null;
  function Capture() {
    captured = useStartup();
    return null;
  }
  renderToStaticMarkup(createElement(StartupProvider, null, createElement(Capture)));
  if (!captured) throw new Error("StartupProvider 상태를 읽지 못했습니다");
  return captured;
}

function switchAccount() {
  const storage = memoryStorage();
  vi.stubGlobal("window", { localStorage: storage, sessionStorage: storage, dispatchEvent: vi.fn() });
  saveSession({ token: "account-a", expires_at: "2030-01-01T00:00:00Z" });
  return () => saveSession({ token: "account-b", expires_at: "2030-01-01T00:00:00Z" });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("계정 전환 중 늦은 진단 응답", () => {
  it("A09 응답은 B 계정의 진단 상태에 적용하지 않는다", async () => {
    const toB = switchAccount();
    let finish: (detail: DiagnosisDetail) => void = () => {};
    vi.mocked(createDiagnosis).mockImplementation(
      () =>
        new Promise<DiagnosisDetail>((resolve) => {
          finish = resolve;
        }),
    );
    const startup = captureStartup();
    const running = startup.runDiagnosis();
    toB();
    finish(SAMPLE_DIAGNOSIS_DETAIL);

    expect(await running).toBe(false);
  });

  it("A11 응답은 B 계정의 진단 ID와 결과에 적용하지 않는다", async () => {
    const toB = switchAccount();
    let finish: (detail: DiagnosisDetail) => void = () => {};
    vi.mocked(getDiagnosis).mockImplementation(
      () =>
        new Promise<DiagnosisDetail>((resolve) => {
          finish = resolve;
        }),
    );
    const startup = captureStartup();
    const opening = startup.openDiagnosisById(SAMPLE_DIAGNOSIS_DETAIL.id);
    toB();
    finish(SAMPLE_DIAGNOSIS_DETAIL);

    expect(await opening).toBe(false);
  });

  it("B로 전환된 뒤 A 화면의 오래된 핸들러가 B 진단을 시작하지 않는다", async () => {
    const toB = switchAccount();
    const startup = captureStartup();
    toB();

    expect(await startup.runDiagnosis()).toBe(false);
    expect(createDiagnosis).not.toHaveBeenCalled();
    expect(await startup.openDiagnosisById(SAMPLE_DIAGNOSIS_DETAIL.id)).toBe(false);
    expect(getDiagnosis).not.toHaveBeenCalled();
  });
});
