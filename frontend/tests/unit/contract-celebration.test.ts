import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearContractCelebration, hasContractCelebration, markContractCelebration } from "@/lib/contract-celebration";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

describe("계약서 검토 완료 축하 (SCRUM-372)", () => {
  beforeEach(() => vi.stubGlobal("window", { sessionStorage: memoryStorage() }));
  afterEach(() => vi.unstubAllGlobals());

  it("처음 확인을 마친 계약은 결과 화면에서 한 번만 축하한다", () => {
    markContractCelebration("c-1");
    expect(hasContractCelebration("c-1")).toBe(true);
    // 띄운 뒤 지우면 새로고침하거나 다시 열어도 띄우지 않는다
    clearContractCelebration();
    expect(hasContractCelebration("c-1")).toBe(false);
  });

  it("다른 계약의 결과 화면에서는 축하하지 않는다", () => {
    markContractCelebration("c-1");
    expect(hasContractCelebration("c-2")).toBe(false);
    expect(hasContractCelebration("c-1")).toBe(true);
  });

  it("저장소를 쓸 수 없으면 오류 없이 축하를 건너뛴다", () => {
    vi.stubGlobal("window", {
      get sessionStorage(): Storage {
        throw new Error("blocked");
      },
    });
    expect(() => markContractCelebration("c-1")).not.toThrow();
    expect(hasContractCelebration("c-1")).toBe(false);
    expect(() => clearContractCelebration()).not.toThrow();
  });
});
