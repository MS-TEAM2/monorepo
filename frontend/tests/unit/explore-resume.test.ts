import { describe, expect, it } from "vitest";

import {
  EXPLORE_RESUME_KEY,
  clearExploreResume,
  parseExploreResume,
  readExploreResumeRaw,
  saveExploreResume,
} from "@/lib/explore-resume";
import type { SessionStorageLike } from "@/lib/session";

function memoryStorage(): SessionStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

describe("로그인 후 상권 지도 이어 보기", () => {
  it("로그인하러 갈 때 남긴 기준·분석 상태를 돌아와서 그대로 읽고, 반영한 뒤 지운다", () => {
    const storage = memoryStorage();
    saveExploreResume({ areaBasis: "dong", analyzed: true }, { storage });
    expect(parseExploreResume(readExploreResumeRaw({ storage }))).toEqual({ areaBasis: "dong", analyzed: true });
    clearExploreResume({ storage });
    expect(readExploreResumeRaw({ storage })).toBeNull();
  });

  it("없거나 깨진 값은 무시한다", () => {
    expect(parseExploreResume(null)).toBeNull();
    expect(parseExploreResume("{")).toBeNull();
    expect(parseExploreResume(JSON.stringify({ areaBasis: "city", analyzed: true }))).toBeNull();
    expect(parseExploreResume(JSON.stringify({ areaBasis: "radius" }))).toBeNull();
  });

  it("저장소를 쓸 수 없어도 오류 없이 넘어간다", () => {
    const broken: SessionStorageLike = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => saveExploreResume({ areaBasis: "dong", analyzed: false }, { storage: broken })).not.toThrow();
    expect(readExploreResumeRaw({ storage: broken })).toBeNull();
    expect(() => clearExploreResume({ storage: broken })).not.toThrow();
  });

  it("탭 저장소 키 하나만 쓴다", () => {
    const storage = memoryStorage();
    saveExploreResume({ areaBasis: "radius", analyzed: true }, { storage });
    expect(storage.getItem(EXPLORE_RESUME_KEY)).not.toBeNull();
  });
});
