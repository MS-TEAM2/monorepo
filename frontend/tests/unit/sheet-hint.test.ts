import { describe, expect, it } from "vitest";

import { hintSeen, markHintSeen, SHEET_HINT_KEY, shouldPlaySheetHint } from "@/lib/sheet-hint";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

const BASE = { sheet: true, collapsed: true, hasResults: false, seen: false, demo: false };

describe("shouldPlaySheetHint (하단 창 끌어 올리기 힌트)", () => {
  it("접힌 하단 창을 처음 볼 때 재생한다", () => {
    expect(shouldPlaySheetHint(BASE)).toBe(true);
  });

  it("펼쳐 본 적이 있으면 재생하지 않는다", () => {
    expect(shouldPlaySheetHint({ ...BASE, seen: true })).toBe(false);
  });

  it("분석 후에는 재생하지 않는다", () => {
    expect(shouldPlaySheetHint({ ...BASE, hasResults: true })).toBe(false);
  });

  it("펼친 창, 사이드 패널, 둘러보기 중에는 재생하지 않는다", () => {
    expect(shouldPlaySheetHint({ ...BASE, collapsed: false })).toBe(false);
    expect(shouldPlaySheetHint({ ...BASE, sheet: false })).toBe(false);
    expect(shouldPlaySheetHint({ ...BASE, demo: true })).toBe(false);
  });
});

describe("hintSeen / markHintSeen", () => {
  it("펼쳤다고 남기면 다음부터 본 것으로 읽는다", () => {
    const storage = memoryStorage();
    expect(hintSeen(storage)).toBe(false);
    markHintSeen(storage);
    expect(hintSeen(storage)).toBe(true);
    expect(storage.getItem(SHEET_HINT_KEY)).toBe("1");
  });

  it("저장소를 쓸 수 없어도 오류 없이 안 본 것으로 둔다", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(hintSeen(broken)).toBe(false);
    expect(() => markHintSeen(broken)).not.toThrow();
    expect(hintSeen(null)).toBe(false);
  });
});
