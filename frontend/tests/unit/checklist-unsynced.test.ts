import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChecklistRecordRequest } from "@/lib/api/checklist";
import { ApiError } from "@/lib/api/errors";
import {
  createChecklistSync,
  loadAccountChecklistRecord,
  resolveAccountRecord,
  toChecklistRecordRequest,
} from "@/lib/checklist/account";
import {
  loadChecklistRecord,
  parseChecklistRecord,
  saveChecklistRecord,
  type ChecklistRecord,
} from "@/lib/checklist/progress";
import type { SessionStorageLike } from "@/lib/session";

function memoryStorage(): SessionStorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const OLD: ChecklistRecord = { category: "cafe", reportType: "휴게음식점", conditions: [], done: [] };
const NEW: ChecklistRecord = { ...OLD, done: ["lease-contract"] };
const oldDto = { ...toChecklistRecordRequest(OLD), updated_at: "2026-12-01T00:00:00Z" };

/** 브라우저 저장소를 쓰는 동기화. enabled 는 로그인 상태 */
function setup(storage: SessionStorageLike, enabled: { value: boolean }) {
  const put = vi.fn<(body: ChecklistRecordRequest, options?: { keepalive?: boolean }) => Promise<unknown>>(
    async () => ({}),
  );
  const sync = createChecklistSync({
    enabled: () => enabled.value,
    put,
    remove: vi.fn(async () => undefined),
    saveLocal: (record) => saveChecklistRecord(record, { storage }),
    clearLocal: vi.fn(),
    delayMs: 600,
  });
  return { sync, put };
}

/** 다시 열 때. 계정에는 예전 기록(OLD)이 있다 */
async function reopen(storage: SessionStorageLike) {
  const upload = vi.fn(async (body: ChecklistRecordRequest) => ({
    record: { ...body, updated_at: "2026-12-02T00:00:00Z" },
  }));
  const result = await loadAccountChecklistRecord({
    local: loadChecklistRecord({ storage }),
    request: async () => ({ record: oldDto }),
    upload,
    saveLocal: (record) => saveChecklistRecord(record, { storage }),
  });
  return { result, upload };
}

describe("계정에 아직 저장되지 않은 체크를 지키기 (SCRUM-287)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("미반영 표시는 이 브라우저에 저장했다가 다시 읽힌다", () => {
    expect(parseChecklistRecord(JSON.stringify({ ...NEW, unsynced: true }))).toEqual({ ...NEW, unsynced: true });
  });

  it("미반영 표시가 있으면 계정 기록보다 이 브라우저 기록을 쓰고 올린다", () => {
    expect(resolveAccountRecord(OLD, { ...NEW, unsynced: true })).toEqual({
      record: { ...NEW, unsynced: true },
      upload: true,
    });
    expect(resolveAccountRecord(OLD, NEW)).toEqual({ record: OLD, upload: false });
  });

  it("1. 체크하고 보내기 전에 탭을 닫아도 다시 열면 그 체크를 계정에 올린다", async () => {
    const storage = memoryStorage();
    const { sync, put } = setup(storage, { value: true });
    sync.save(NEW);
    // 0.6초 안에 닫혀 요청이 나가지 않았다
    expect(put).not.toHaveBeenCalled();

    const { result, upload } = await reopen(storage);
    expect(upload).toHaveBeenCalledWith(toChecklistRecordRequest(NEW));
    expect(result).toMatchObject({ status: "loaded", record: NEW });
    expect(loadChecklistRecord({ storage })).toEqual(NEW);
  });

  it("1. 탭을 닫거나 숨길 때는 모아 둔 저장을 keepalive 로 바로 보낸다", async () => {
    const storage = memoryStorage();
    const { sync, put } = setup(storage, { value: true });
    sync.save(NEW);
    await sync.flush({ keepalive: true });
    expect(put).toHaveBeenCalledWith(toChecklistRecordRequest(NEW), { keepalive: true });
    // 저장되면 미반영 표시를 뗀다
    expect(loadChecklistRecord({ storage })).toEqual(NEW);
  });

  it("2. 계정 저장이 실패한 뒤 체크 없이 다시 열어도 예전 계정 기록으로 되돌아가지 않는다", async () => {
    const storage = memoryStorage();
    const { sync, put } = setup(storage, { value: true });
    put.mockRejectedValue(new ApiError("server", 503));
    sync.save(NEW);
    await sync.flush();
    expect(loadChecklistRecord({ storage })).toEqual({ ...NEW, unsynced: true });

    const { result, upload } = await reopen(storage);
    expect(upload).toHaveBeenCalledWith(toChecklistRecordRequest(NEW));
    expect(result).toMatchObject({ record: NEW });
  });

  it("2. 다시 올리기도 실패하면 미반영 표시를 남겨 다음에 또 올린다", async () => {
    const storage = memoryStorage();
    saveChecklistRecord({ ...NEW, unsynced: true }, { storage });
    await loadAccountChecklistRecord({
      local: loadChecklistRecord({ storage }),
      request: async () => ({ record: oldDto }),
      upload: async () => {
        throw new ApiError("network", null);
      },
      saveLocal: (record) => saveChecklistRecord(record, { storage }),
    });
    expect(loadChecklistRecord({ storage })).toEqual({ ...NEW, unsynced: true });
  });

  it("3. 401 이면 실패를 unauthorized 오류로 알리고, 로그인이 끝난 뒤에는 남은 저장을 보내지 않는다", async () => {
    const storage = memoryStorage();
    const loggedIn = { value: true };
    const { sync, put } = setup(storage, loggedIn);
    const listener = vi.fn();
    sync.onError(listener);
    put.mockRejectedValueOnce(new ApiError("unauthorized", 401));
    sync.save(NEW);
    await sync.flush();
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ kind: "unauthorized" }));

    // 로그인이 끝난 상태에서 화면을 떠날 때
    sync.save(OLD);
    loggedIn.value = false;
    await sync.flush();
    expect(put).toHaveBeenCalledTimes(1);
  });

  it("3. 로그인이 끝난 뒤의 체크는 미반영 표시 없이 이 브라우저에만 저장한다", async () => {
    const storage = memoryStorage();
    const { sync, put } = setup(storage, { value: false });
    sync.save(NEW);
    await vi.runAllTimersAsync();
    expect(put).not.toHaveBeenCalled();
    expect(loadChecklistRecord({ storage })).toEqual(NEW);
  });

  it("4. 불러오는 동안 체크하면 예전 계정 기록으로 이 브라우저 기록을 덮지 않는다", async () => {
    const storage = memoryStorage();
    const { sync } = setup(storage, { value: true });
    saveChecklistRecord(OLD, { storage });
    const startRevision = sync.revision();
    let answer: (value: { record: typeof oldDto }) => void = () => {};
    const loading = loadAccountChecklistRecord({
      local: loadChecklistRecord({ storage }),
      request: () => new Promise((resolve) => (answer = resolve)),
      saveLocal: (record) => saveChecklistRecord(record, { storage }),
      isStale: () => sync.revision() !== startRevision,
    });

    sync.save(NEW);
    answer({ record: oldDto });
    await loading;
    expect(loadChecklistRecord({ storage })).toEqual({ ...NEW, unsynced: true });
  });

  it("4. 불러오는 동안 체크하면 예전 브라우저 기록을 계정에 올리지 않는다", async () => {
    const upload = vi.fn();
    await loadAccountChecklistRecord({
      local: { ...OLD, unsynced: true },
      request: async () => ({ record: null }),
      upload,
      saveLocal: vi.fn(),
      isStale: () => true,
    });
    expect(upload).not.toHaveBeenCalled();
  });

  it("보낸 뒤 더 체크했으면 미반영 표시를 떼지 않는다", async () => {
    const storage = memoryStorage();
    const { sync, put } = setup(storage, { value: true });
    let finish = () => {};
    put.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    sync.save(OLD);
    const sending = sync.flush();
    await vi.advanceTimersByTimeAsync(0);
    sync.save(NEW);
    finish();
    await sending;
    expect(loadChecklistRecord({ storage })).toEqual({ ...NEW, unsynced: true });
  });
});
