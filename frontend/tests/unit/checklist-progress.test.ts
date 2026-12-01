import { describe, expect, it } from "vitest";

import {
  CHECKLIST_STORAGE_KEY,
  clearChecklistRecord,
  loadChecklistRecord,
  parseChecklistRecord,
  resolveChecklistEntry,
  saveChecklistRecord,
  type ChecklistRecord,
} from "@/lib/checklist/progress";
import type { SessionStorageLike } from "@/lib/session";

function memoryStorage(initial: Record<string, string> = {}): SessionStorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
    removeItem: (key) => {
      delete data[key];
    },
  };
}

const failingStorage: SessionStorageLike = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("quota");
  },
  removeItem: () => {
    throw new Error("blocked");
  },
};

const CAFE: ChecklistRecord = {
  category: "cafe",
  reportType: "휴게음식점",
  conditions: ["delivery", "staff"],
  done: ["hygiene-education", "business-report"],
};

describe("체크리스트 기록 저장 (R5, 1업종)", () => {
  it("업종·신고 종류·조건·완료 표시를 저장하고 새로고침 뒤 다시 읽는다", () => {
    const storage = memoryStorage();
    saveChecklistRecord(CAFE, { storage });
    expect(loadChecklistRecord({ storage })).toEqual({ ...CAFE, done: ["business-report", "hygiene-education"] });
  });

  it("한 업종만 남는다. 다른 업종을 저장하면 이전 기록을 덮어쓴다", () => {
    const storage = memoryStorage();
    saveChecklistRecord(CAFE, { storage });
    saveChecklistRecord({ category: "korean", reportType: null, conditions: [], done: [] }, { storage });
    expect(loadChecklistRecord({ storage })).toEqual({
      category: "korean",
      reportType: null,
      conditions: [],
      done: [],
    });
  });

  it("기록을 지우면 다음 방문은 처음부터 고른다", () => {
    const storage = memoryStorage();
    saveChecklistRecord(CAFE, { storage });
    clearChecklistRecord({ storage });
    expect(storage.data[CHECKLIST_STORAGE_KEY]).toBeUndefined();
    expect(loadChecklistRecord({ storage })).toBeNull();
  });

  it("저장소가 없거나 읽기·쓰기에 실패해도 오류 없이 기록 없음으로 동작한다", () => {
    expect(loadChecklistRecord({ storage: null })).toBeNull();
    expect(loadChecklistRecord({ storage: failingStorage })).toBeNull();
    expect(() => saveChecklistRecord(CAFE, { storage: failingStorage })).not.toThrow();
    expect(() => clearChecklistRecord({ storage: failingStorage })).not.toThrow();
  });

  it("깨진 값이나 모르는 업종은 기록 없음, 모르는 조건·잘못된 id 는 버린다", () => {
    expect(parseChecklistRecord(null)).toBeNull();
    expect(parseChecklistRecord("{")).toBeNull();
    expect(parseChecklistRecord("[]")).toBeNull();
    expect(parseChecklistRecord('{"category":"sushi"}')).toBeNull();
    expect(
      parseChecklistRecord(
        '{"category":"korean","reportType":"주점","conditions":["big","unknown"],"done":["hygiene-education",3,""]}',
      ),
    ).toEqual({ category: "korean", reportType: null, conditions: ["big"], done: ["hygiene-education"] });
  });
});

describe("다른 업종에서 체크리스트로 올 때 (SCRUM-246)", () => {
  const KOREAN_DONE: ChecklistRecord = {
    category: "korean",
    reportType: null,
    conditions: [],
    done: ["hygiene-education"],
  };

  it("넘겨받은 업종이 없거나 같으면 기록 그대로, 묻지 않는다", () => {
    expect(resolveChecklistEntry(KOREAN_DONE, null)).toEqual({ record: KOREAN_DONE, suggested: null });
    expect(resolveChecklistEntry(KOREAN_DONE, "korean")).toEqual({ record: KOREAN_DONE, suggested: null });
    expect(resolveChecklistEntry(null, "cafe")).toEqual({ record: null, suggested: null });
  });

  it("다른 업종인데 체크한 항목이 있으면 기록을 지키고 바꿀지 묻는다", () => {
    expect(resolveChecklistEntry(KOREAN_DONE, "cafe")).toEqual({ record: KOREAN_DONE, suggested: "cafe" });
  });

  it("다른 업종인데 체크한 항목이 없으면 기록을 쓰지 않고 넘겨받은 업종으로 새로 시작한다", () => {
    expect(resolveChecklistEntry({ ...KOREAN_DONE, done: [] }, "cafe")).toEqual({ record: null, suggested: null });
  });
});

describe("모두 체크했을 때의 축하 기록", () => {
  it("한 번 보여 줬으면 기록에 남아, 체크를 풀었다 다시 해도 다시 띄우지 않을 수 있다", () => {
    const storage = memoryStorage();
    saveChecklistRecord({ ...CAFE, celebrated: true }, { storage });
    expect(loadChecklistRecord({ storage })?.celebrated).toBe(true);
  });

  it("보여 준 적이 없거나 예전 기록이면 값이 없다", () => {
    expect(parseChecklistRecord(JSON.stringify(CAFE))?.celebrated).toBeUndefined();
    expect(parseChecklistRecord(JSON.stringify({ ...CAFE, celebrated: "yes" }))?.celebrated).toBeUndefined();
  });

  it("기록을 지우면(초기화·업종 변경) 축하 기록도 사라진다", () => {
    const storage = memoryStorage();
    saveChecklistRecord({ ...CAFE, celebrated: true }, { storage });
    clearChecklistRecord({ storage });
    expect(loadChecklistRecord({ storage })).toBeNull();
  });
});
