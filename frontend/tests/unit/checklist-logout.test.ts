import { describe, expect, it, vi } from "vitest";

import { loadAccountChecklistRecord, toChecklistRecordRequest } from "@/lib/checklist/account";
import { loadChecklistRecord, saveChecklistRecord, type ChecklistRecord } from "@/lib/checklist/progress";
import { clearSession, getSessionToken, saveSession, type SessionStorageLike } from "@/lib/session";

function memoryStorage(): SessionStorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const NOW = Date.parse("2026-12-02T00:00:00Z");
const LATER = "2026-12-30T00:00:00Z";
const CAFE: ChecklistRecord = { category: "cafe", reportType: "휴게음식점", conditions: [], done: ["lease-contract"] };

/** 계정 기록이 없는 계정으로 로그인한 채 체크리스트를 열 때. 무엇을 올리는지 돌려준다 */
async function openWithEmptyAccount(storage: SessionStorageLike) {
  const upload = vi.fn(async () => ({ record: null }));
  await loadAccountChecklistRecord({
    local: loadChecklistRecord({ storage }),
    request: async () => ({ record: null }),
    upload,
    saveLocal: (record) => saveChecklistRecord(record, { storage }),
  });
  return upload;
}

describe("로그인이 끝나면 브라우저 체크리스트 기록을 지운다 (SCRUM-288)", () => {
  it("A 로그아웃 뒤 계정 기록이 없는 B가 로그인해도 A의 기록이 B에 올라가지 않는다", async () => {
    const storage = memoryStorage();
    saveSession({ token: "a", expires_at: LATER }, { storage, now: NOW });
    saveChecklistRecord(CAFE, { storage });

    clearSession({ storage });
    expect(loadChecklistRecord({ storage })).toBeNull();

    saveSession({ token: "b", expires_at: LATER }, { storage, now: NOW });
    expect(await openWithEmptyAccount(storage)).not.toHaveBeenCalled();
  });

  it("로그인 전에 쓴 기록은 처음 로그인한 계정에 올린다", async () => {
    const storage = memoryStorage();
    saveChecklistRecord(CAFE, { storage });

    saveSession({ token: "a", expires_at: LATER }, { storage, now: NOW });
    expect(await openWithEmptyAccount(storage)).toHaveBeenCalledWith(toChecklistRecordRequest(CAFE));
  });

  it("로그인 전 요청이 401을 받아 세션을 정리해도 로그인 전 기록은 남는다", () => {
    const storage = memoryStorage();
    saveChecklistRecord(CAFE, { storage });

    clearSession({ storage });
    expect(loadChecklistRecord({ storage })).toEqual(CAFE);
  });

  it("토큰이 만료돼 정리될 때도 지운다", () => {
    const storage = memoryStorage();
    saveSession({ token: "a", expires_at: LATER }, { storage, now: NOW });
    saveChecklistRecord(CAFE, { storage });

    expect(getSessionToken({ storage, now: Date.parse(LATER) + 1 })).toBeNull();
    expect(loadChecklistRecord({ storage })).toBeNull();
  });
});
