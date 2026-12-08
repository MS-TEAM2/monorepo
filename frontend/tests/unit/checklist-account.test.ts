import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChecklistRecordDto, ChecklistRecordRequest } from "@/lib/api/checklist";
import { findMock } from "@/lib/api/mock";
import {
  createChecklistSync,
  fromChecklistRecordDto,
  loadAccountChecklistRecord,
  resolveAccountRecord,
  sameChecklistRecord,
  toChecklistRecordRequest,
} from "@/lib/checklist/account";
import type { ChecklistRecord } from "@/lib/checklist/progress";
import "@/lib/mock";

const CAFE: ChecklistRecord = {
  category: "cafe",
  reportType: "휴게음식점",
  conditions: ["franchise"],
  done: ["lease-contract", "building-use", "lease-contract"],
};

const KOREAN: ChecklistRecord = { category: "korean", reportType: null, conditions: [], done: ["hygiene-education"] };

const dto = (record: Partial<ChecklistRecordDto> = {}): ChecklistRecordDto => ({
  category_id: "cafe",
  report_type: "휴게음식점",
  conditions: ["franchise"],
  done: ["building-use", "lease-contract"],
  updated_at: "2026-12-02T00:00:00Z",
  ...record,
});

describe("체크리스트 기록 ↔ 계정 형식 (A35·A36)", () => {
  it("요청 본문은 서버 이름을 쓰고 중복을 없애 정렬한다", () => {
    expect(toChecklistRecordRequest({ ...CAFE, celebrated: true })).toEqual({
      category_id: "cafe",
      report_type: "휴게음식점",
      conditions: ["franchise"],
      done: ["building-use", "lease-contract"],
    });
  });

  it("계정 기록을 화면 기록으로 바꾸고, 모르는 업종이면 null, 모르는 조건은 버린다", () => {
    expect(fromChecklistRecordDto(dto(), null)).toEqual({
      category: "cafe",
      reportType: "휴게음식점",
      conditions: ["franchise"],
      done: ["building-use", "lease-contract"],
    });
    expect(fromChecklistRecordDto(dto({ category_id: "sushi" }), null)).toBeNull();
    expect(fromChecklistRecordDto(dto({ conditions: ["franchise", "unknown"] }), null)?.conditions).toEqual([
      "franchise",
    ]);
    expect(fromChecklistRecordDto(null, CAFE)).toBeNull();
  });

  it("축하 표시는 이 브라우저 기록이 같은 업종일 때만 이어간다", () => {
    expect(fromChecklistRecordDto(dto(), { ...CAFE, celebrated: true })?.celebrated).toBe(true);
    expect(fromChecklistRecordDto(dto(), { ...KOREAN, celebrated: true })?.celebrated).toBeUndefined();
  });

  it("순서·중복이 달라도 같은 기록으로 본다", () => {
    expect(sameChecklistRecord(CAFE, { ...CAFE, done: ["building-use", "lease-contract"] })).toBe(true);
    expect(sameChecklistRecord(CAFE, KOREAN)).toBe(false);
    expect(sameChecklistRecord(CAFE, { ...CAFE, celebrated: true })).toBe(false);
    expect(sameChecklistRecord(null, null)).toBe(true);
    expect(sameChecklistRecord(CAFE, null)).toBe(false);
  });
});

describe("로그인한 채 열 때 어느 기록을 쓸지 (합의 2026-12-02)", () => {
  it("계정 기록이 있으면 계정 기록을 쓴다. 업종이 달라도 합치지 않는다", () => {
    expect(resolveAccountRecord(KOREAN, CAFE)).toEqual({ record: KOREAN, upload: false });
  });

  it("계정 기록이 없고 이 브라우저 기록만 있으면 그 기록을 올린다", () => {
    expect(resolveAccountRecord(null, CAFE)).toEqual({ record: CAFE, upload: true });
  });

  it("둘 다 없으면 새로 시작한다", () => {
    expect(resolveAccountRecord(null, null)).toEqual({ record: null, upload: false });
  });
});

describe("계정 기록 불러오기", () => {
  it("계정 기록이 있으면 그 기록을 쓰고 이 브라우저에도 남긴다", async () => {
    const saveLocal = vi.fn();
    const upload = vi.fn();
    const result = await loadAccountChecklistRecord({
      local: KOREAN,
      request: async () => ({ record: dto() }),
      upload,
      saveLocal,
    });
    expect(result).toEqual({
      status: "loaded",
      record: fromChecklistRecordDto(dto(), null),
      updatedAt: "2026-12-02T00:00:00Z",
    });
    expect(saveLocal).toHaveBeenCalledWith(fromChecklistRecordDto(dto(), null));
    expect(upload).not.toHaveBeenCalled();
  });

  it("계정 기록이 없으면 이 브라우저 기록을 계정에 올린다", async () => {
    const upload = vi.fn(async () => ({ record: dto({ updated_at: "2026-12-02T03:00:00Z" }) }));
    const result = await loadAccountChecklistRecord({
      local: CAFE,
      request: async () => ({ record: null }),
      upload,
      saveLocal: vi.fn(),
    });
    expect(result).toEqual({ status: "loaded", record: CAFE, updatedAt: "2026-12-02T03:00:00Z" });
    expect(upload).toHaveBeenCalledWith(toChecklistRecordRequest(CAFE));
  });

  it("올리기에 실패해도 이 브라우저 기록으로 보여 준다", async () => {
    const result = await loadAccountChecklistRecord({
      local: CAFE,
      request: async () => ({ record: null }),
      upload: async () => {
        throw new Error("network");
      },
      saveLocal: vi.fn(),
    });
    expect(result).toEqual({ status: "loaded", record: CAFE, updatedAt: null });
  });

  it("조회에 실패하면 failed: 화면은 이 브라우저 기록을 그대로 쓴다", async () => {
    const saveLocal = vi.fn();
    const result = await loadAccountChecklistRecord({
      local: CAFE,
      request: async () => {
        throw new Error("503");
      },
      saveLocal,
    });
    expect(result).toEqual({ status: "failed" });
    expect(saveLocal).not.toHaveBeenCalled();
  });

  it("A35 응답 전에 계정이 바뀌면 A의 브라우저 기록을 B에게 올리지 않는다", async () => {
    let sessionVersion = 1;
    let completeRequest: (value: { record: ChecklistRecordDto | null }) => void = () => {};
    const request = vi.fn(
      () =>
        new Promise<{ record: ChecklistRecordDto | null }>((resolve) => {
          completeRequest = resolve;
        }),
    );
    const upload = vi.fn(async () => ({ record: dto() }));
    const saveLocal = vi.fn();
    const loading = loadAccountChecklistRecord({
      local: CAFE,
      request,
      upload,
      saveLocal,
      sessionVersion: () => sessionVersion,
    });
    sessionVersion = 2;
    completeRequest({ record: null });

    expect(await loading).toEqual({ status: "stale" });
    expect(upload).not.toHaveBeenCalled();
    expect(saveLocal).not.toHaveBeenCalled();
  });
});

describe("체크리스트 저장 (이 브라우저 + 계정)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(enabled = true) {
    const put = vi.fn<(body: ChecklistRecordRequest) => Promise<unknown>>(async () => ({}));
    const remove = vi.fn(async () => undefined);
    const saveLocal = vi.fn();
    const clearLocal = vi.fn();
    const sync = createChecklistSync({ enabled: () => enabled, put, remove, saveLocal, clearLocal, delayMs: 600 });
    return { sync, put, remove, saveLocal, clearLocal };
  }

  it("로그인 전에는 이 브라우저에만 저장한다", async () => {
    const { sync, put, saveLocal } = setup(false);
    sync.save(CAFE);
    await vi.runAllTimersAsync();
    expect(saveLocal).toHaveBeenCalledWith(CAFE);
    expect(put).not.toHaveBeenCalled();
  });

  it("연달아 체크하면 이 브라우저에는 매번, 계정에는 마지막 값만 보낸다", async () => {
    const { sync, put, saveLocal } = setup();
    sync.save(KOREAN);
    sync.save({ ...KOREAN, done: [] });
    sync.save(CAFE);
    expect(saveLocal).toHaveBeenCalledTimes(3);
    expect(put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledWith(toChecklistRecordRequest(CAFE));
  });

  it("화면을 떠나면 모아 둔 저장을 바로 보낸다", async () => {
    const { sync, put } = setup();
    sync.save(CAFE);
    await sync.flush();
    expect(put).toHaveBeenCalledWith(toChecklistRecordRequest(CAFE));
  });

  it("업종을 바꿔 지우면 모아 둔 저장을 버리고 계정 기록도 지운다(A37)", async () => {
    const { sync, put, remove, clearLocal } = setup();
    sync.save(CAFE);
    sync.clear();
    await vi.runAllTimersAsync();
    expect(clearLocal).toHaveBeenCalled();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(put).not.toHaveBeenCalled();
  });

  it("요청은 보낸 순서대로 하나씩 보낸다(지운 뒤 새 업종 저장이 지우기보다 먼저 끝나지 않는다)", async () => {
    const order: string[] = [];
    let finishRemove = () => {};
    const remove = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRemove = () => {
            order.push("remove");
            resolve();
          };
        }),
    );
    const put = vi.fn(async () => {
      order.push("put");
    });
    const sync = createChecklistSync({
      enabled: () => true,
      put,
      remove,
      saveLocal: vi.fn(),
      clearLocal: vi.fn(),
      delayMs: 600,
    });
    sync.clear();
    sync.save(KOREAN);
    await vi.advanceTimersByTimeAsync(600);
    expect(put).not.toHaveBeenCalled();
    finishRemove();
    await vi.runAllTimersAsync();
    expect(order).toEqual(["remove", "put"]);
  });

  it("계정 저장이 연달아 실패하면 처음 한 번만 알리고, 성공하면 다시 알릴 수 있다", async () => {
    const { sync, put } = setup();
    const listener = vi.fn();
    sync.onError(listener);
    put.mockRejectedValue(new Error("503"));
    sync.save(CAFE);
    await sync.flush();
    sync.save(KOREAN);
    await sync.flush();
    expect(listener).toHaveBeenCalledTimes(1);
    put.mockResolvedValue({});
    sync.save(CAFE);
    await sync.flush();
    put.mockRejectedValue(new Error("503"));
    sync.save(KOREAN);
    await sync.flush();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("저장·삭제할 때마다 revision 이 는다(불러오는 동안 바뀌었는지 알아본다)", () => {
    const { sync } = setup(false);
    const before = sync.revision();
    sync.save(CAFE);
    sync.clear();
    expect(sync.revision()).toBe(before + 2);
  });

  it("A의 대기 저장이 B 로그인 뒤 B 계정으로 전송되지 않는다", async () => {
    let sessionVersion = 1;
    const put = vi.fn(async () => undefined);
    const sync = createChecklistSync({
      enabled: () => true,
      sessionVersion: () => sessionVersion,
      put,
      remove: vi.fn(async () => undefined),
      saveLocal: vi.fn(),
      clearLocal: vi.fn(),
      delayMs: 600,
    });
    sync.save(CAFE);
    sessionVersion = 2;
    await vi.runAllTimersAsync();
    expect(put).not.toHaveBeenCalled();
  });

  it("A36 응답이 B 로그인 뒤 도착해도 A 기록을 브라우저에 되살리지 않는다", async () => {
    let sessionVersion = 1;
    let completePut: () => void = () => {};
    const put = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          completePut = resolve;
        }),
    );
    const saveLocal = vi.fn();
    const sync = createChecklistSync({
      enabled: () => true,
      sessionVersion: () => sessionVersion,
      put,
      remove: vi.fn(async () => undefined),
      saveLocal,
      clearLocal: vi.fn(),
      delayMs: 600,
    });
    sync.save(CAFE);
    await vi.advanceTimersByTimeAsync(600);
    expect(put).toHaveBeenCalledTimes(1);
    sessionVersion = 2;
    completePut();
    await sync.flush();
    expect(saveLocal).toHaveBeenCalledTimes(1);
  });

  it("A의 저장 뒤에 대기하던 A37 삭제가 B 계정에서 실행되지 않는다", async () => {
    let sessionVersion = 1;
    let completePut: () => void = () => {};
    const put = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          completePut = resolve;
        }),
    );
    const remove = vi.fn(async () => undefined);
    const sync = createChecklistSync({
      enabled: () => true,
      sessionVersion: () => sessionVersion,
      put,
      remove,
      saveLocal: vi.fn(),
      clearLocal: vi.fn(),
      delayMs: 600,
    });
    sync.save(CAFE);
    await vi.advanceTimersByTimeAsync(600);
    sync.clear();
    sessionVersion = 2;
    completePut();
    await sync.flush();
    expect(remove).not.toHaveBeenCalled();
  });
});

describe("체크리스트 기록 예시 응답", () => {
  it("로그인 전에는 401, 저장하면 중복을 없애 정렬하고 조회·삭제할 수 있다", () => {
    const get = findMock("GET", "/api/v1/checklist-record");
    const put = findMock("PUT", "/api/v1/checklist-record");
    const del = findMock("DELETE", "/api/v1/checklist-record");
    expect(get && put && del).toBeTruthy();
    if (!get || !put || !del) return;
    const request = (authenticated: boolean, body?: unknown) => ({
      method: "GET" as const,
      path: "/api/v1/checklist-record",
      query: new URLSearchParams(),
      body,
      authenticated,
    });
    expect(() => get(request(false))).toThrow();
    expect(() => put(request(true, { category_id: "" }))).toThrow();
    const saved = put(request(true, toChecklistRecordRequest(CAFE))) as { record: ChecklistRecordDto };
    expect(saved.record.done).toEqual(["building-use", "lease-contract"]);
  });
});
