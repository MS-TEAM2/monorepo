import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import { BulkDeleteBar, SelectToggle } from "@/components/screens/record-bulk-delete";
import type { BulkDeleteResponse } from "@/lib/api/diagnoses";
import { ApiError } from "@/lib/api/errors";
import { findMock } from "@/lib/api/mock";
import { holdsDeletedDiagnosis } from "@/lib/diagnosis-edit";
import { resetSampleContracts, SAMPLE_CONTRACT_ID } from "@/lib/mock/contracts";
import { resetDeletedSampleDiagnoses, SAMPLE_DIAGNOSIS_ID, SAMPLE_OTHER_DIAGNOSIS_ID } from "@/lib/mock/diagnoses";
import { appendRecordPage, initialRecordPage, removeRecords, startRecordPage } from "@/lib/record-pages";
import {
  BULK_DELETE_MAX,
  bulkDeleteFailure,
  bulkDeleteNotice,
  isSelectionFull,
  removedIds,
  toggleSelection,
  type Selection,
} from "@/lib/record-selection";
import "@/lib/mock";

const response = (parts: Partial<BulkDeleteResponse>): BulkDeleteResponse => ({
  deleted_ids: [],
  deleting_ids: [],
  not_found_ids: [],
  ...parts,
});

const ids = (count: number) => Array.from({ length: count }, (_, i) => `id-${i}`);

describe("선택 상태 (SCRUM-344)", () => {
  it("누르면 고르고, 다시 누르면 푼다", () => {
    const one = toggleSelection(new Set(), "a");
    expect([...one]).toEqual(["a"]);
    expect([...toggleSelection(one, "a")]).toEqual([]);
  });

  it(`${BULK_DELETE_MAX}개까지만 고르고, 그다음은 막는다. 고른 것은 풀 수 있다`, () => {
    let selection: Selection = new Set();
    for (const id of ids(BULK_DELETE_MAX)) selection = toggleSelection(selection, id);
    expect(selection.size).toBe(50);
    expect(isSelectionFull(selection)).toBe(true);
    expect(toggleSelection(selection, "one-more")).toBe(selection);
    const released = toggleSelection(selection, "id-0");
    expect(released.size).toBe(49);
    expect(isSelectionFull(released)).toBe(false);
  });
});

describe("지운 뒤 목록 (SCRUM-344)", () => {
  type Item = { id: string };
  const loaded = appendRecordPage(initialRecordPage<Item>(), {
    items: ["a", "b", "c"].map((id) => ({ id })),
    next_cursor: "cursor-3",
    total: 10,
  });

  it("응답의 세 묶음을 모두 목록에서 뺀다", () => {
    const removed = removedIds(response({ deleted_ids: ["a"], deleting_ids: ["b"], not_found_ids: ["x"] }));
    expect(removed).toEqual(["a", "b", "x"]);
  });

  it("목록에서 빼고 total 을 뺀 수만큼 줄이며, 커서는 그대로 둔다", () => {
    const next = removeRecords(loaded, ["a", "c", "not-loaded"]);
    expect(next.items.map((i) => i.id)).toEqual(["b"]);
    expect(next).toMatchObject({ total: 8, nextCursor: "cursor-3", loading: false, error: null });
  });

  it("total 은 0 아래로 내려가지 않고, 아직 받지 못했으면 null 그대로다", () => {
    const small = { ...loaded, total: 1 };
    expect(removeRecords(small, ["a", "b"]).total).toBe(0);
    expect(removeRecords(initialRecordPage<Item>(), ["a"]).total).toBeNull();
  });

  it("불러오는 중 상태는 건드리지 않는다", () => {
    expect(removeRecords(startRecordPage(loaded), ["a"]).loading).toBe(true);
  });
});

describe("삭제 결과 안내 (SCRUM-344)", () => {
  it("모두 지웠으면 지운 수", () => {
    expect(bulkDeleteNotice(response({ deleted_ids: ["a", "b"] }), "진단")).toEqual({
      kind: "success",
      title: "진단 2개를 삭제했어요",
      description: undefined,
    });
  });

  it("정리 중인 것도 지운 수에 넣고 곧 끝난다고 알린다", () => {
    const notice = bulkDeleteNotice(response({ deleted_ids: ["a"], deleting_ids: ["b"] }), "계약서");
    expect(notice.title).toBe("계약서 2개를 삭제했어요");
    expect(notice.description).toBe("남은 정리는 곧 끝나요.");
  });

  it("일부가 이미 지워졌으면 오류가 아니라 안내로 몇 개인지 알린다", () => {
    const notice = bulkDeleteNotice(response({ deleted_ids: ["a"], not_found_ids: ["b", "c"] }), "진단");
    expect(notice.kind).toBe("success");
    expect(notice.description).toBe("2개는 이미 지워졌거나 보관 기간이 지나 목록에서 뺐어요.");
  });

  it("모두 이미 지워졌으면 안내만", () => {
    const notice = bulkDeleteNotice(response({ not_found_ids: ["a"] }), "진단");
    expect(notice).toMatchObject({ kind: "info", title: "이미 지워진 기록이에요" });
  });

  it("실패는 오류 종류로 바꾼다. 403(약관 동의 전)은 찾을 수 없음이 아니라 다시 시도다", () => {
    expect(bulkDeleteFailure(new ApiError("unauthorized", 401, "unauthorized"))).toBe("unauthorized");
    expect(bulkDeleteFailure(new ApiError("server", 503, null))).toBe("server");
    expect(bulkDeleteFailure(new ApiError("not_found", 403, "consent_required"))).toBe("server");
    expect(bulkDeleteFailure(new TypeError("fetch failed"))).toBe("network");
  });
});

describe("예시 응답 A39·A40 (SCRUM-344)", () => {
  afterEach(() => {
    resetDeletedSampleDiagnoses();
    resetSampleContracts();
  });

  const call = (method: "GET" | "POST", path: string, body?: unknown, authenticated = true) => {
    const handler = findMock(method, path);
    if (!handler) throw new Error(`예시 응답 없음: ${method} ${path}`);
    return handler({ method, path, query: new URLSearchParams({ limit: "100" }), body, authenticated });
  };
  const listIds = (path: string) => (call("GET", path) as { items: { id: string }[] }).items.map((item) => item.id);
  const total = (path: string) => (call("GET", path) as { total: number }).total;

  it("진단: 고른 것을 지우면 목록과 total 에서 빠지고, 없던 것은 not_found_ids 다", () => {
    const before = total("/api/v1/diagnoses");
    const result = call("POST", "/api/v1/diagnoses/bulk-delete", {
      ids: [SAMPLE_DIAGNOSIS_ID, SAMPLE_DIAGNOSIS_ID, "00000000-0000-4000-8000-00000000dead"],
    });
    expect(result).toEqual({
      deleted_ids: [SAMPLE_DIAGNOSIS_ID],
      deleting_ids: [],
      not_found_ids: ["00000000-0000-4000-8000-00000000dead"],
    });
    expect(listIds("/api/v1/diagnoses")).not.toContain(SAMPLE_DIAGNOSIS_ID);
    expect(listIds("/api/v1/diagnoses")).toContain(SAMPLE_OTHER_DIAGNOSIS_ID);
    expect(total("/api/v1/diagnoses")).toBe(before - 1);
    expect(() => call("GET", `/api/v1/diagnoses/${SAMPLE_DIAGNOSIS_ID}`)).toThrow();
  });

  it("계약: 목록의 계약을 모두 지우면 빈 목록이 되고, 다시 지우면 모두 not_found_ids 다", () => {
    const all = listIds("/api/v1/contracts");
    expect(all.length).toBeGreaterThan(1);
    expect(call("POST", "/api/v1/contracts/bulk-delete", { ids: all })).toMatchObject({ deleted_ids: all });
    expect(total("/api/v1/contracts")).toBe(0);
    expect(call("POST", "/api/v1/contracts/bulk-delete", { ids: all })).toMatchObject({
      deleted_ids: [],
      not_found_ids: all,
    });
  });

  it("진단을 지우면 그 진단에 연결한 예시 계약은 연결이 풀린다(A12)", () => {
    const linked = () => call("GET", `/api/v1/contracts/${SAMPLE_CONTRACT_ID}`) as { diagnosis_id: string | null };
    expect(linked().diagnosis_id).toBe(SAMPLE_DIAGNOSIS_ID);
    call("POST", "/api/v1/diagnoses/bulk-delete", { ids: [SAMPLE_DIAGNOSIS_ID] });
    expect(linked().diagnosis_id).toBeNull();
    const item = (call("GET", "/api/v1/contracts") as { items: { id: string; diagnosis: unknown }[] }).items.find(
      ({ id }) => id === SAMPLE_CONTRACT_ID,
    );
    expect(item?.diagnosis).toBeNull();
  });

  it.each(["/api/v1/diagnoses/bulk-delete", "/api/v1/contracts/bulk-delete"])(
    "%s: 0개나 51개는 422, 로그인 전에는 401",
    (path) => {
      expect(() => call("POST", path, { ids: [] })).toThrow(expect.objectContaining({ status: 422 }));
      expect(() => call("POST", path, { ids: ids(51) })).toThrow(expect.objectContaining({ status: 422 }));
      expect(() => call("POST", path, { ids: ["a"] }, false)).toThrow(expect.objectContaining({ status: 401 }));
    },
  );
});

describe("지운 진단을 화면 상태가 들고 있는지 (SCRUM-344)", () => {
  it("지금 진단이나 재사용할 진단을 지웠으면 비워야 한다", () => {
    expect(holdsDeletedDiagnosis(["a", "b"], { heldId: "b", savedId: null })).toBe(true);
    expect(holdsDeletedDiagnosis(["a"], { heldId: null, savedId: "a" })).toBe(true);
  });

  it("다른 진단을 지웠거나 들고 있는 진단이 없으면 그대로 둔다", () => {
    expect(holdsDeletedDiagnosis(["a"], { heldId: "b", savedId: "b" })).toBe(false);
    expect(holdsDeletedDiagnosis(["a"], { heldId: null, savedId: null })).toBe(false);
    expect(holdsDeletedDiagnosis([], { heldId: "a", savedId: "a" })).toBe(false);
  });
});

describe("선택 삭제 화면 (SCRUM-344)", () => {
  const noop = () => {};
  const bar = (overrides: Partial<Parameters<typeof BulkDeleteBar>[0]["state"]> = {}) =>
    renderToStaticMarkup(
      createElement(BulkDeleteBar, {
        state: {
          noun: "진단",
          selecting: true,
          selected: new Set<string>(),
          confirming: false,
          pending: false,
          error: null,
          clear: noop,
          setConfirming: noop,
          run: noop,
          ...overrides,
        },
        onLogin: noop,
      }),
    );

  it("선택 모드가 아니면 아래 줄을 그리지 않는다", () => {
    expect(bar({ selecting: false })).toBe("");
  });

  it("고른 수를 보여 주고, 하나도 안 골랐으면 선택 해제·삭제를 막는다", () => {
    const none = bar();
    expect(none).toContain("0개 선택");
    expect(none.match(/disabled=""/g)).toHaveLength(2);
    const some = bar({ selected: new Set(["a", "b"]) });
    expect(some).toContain("2개 선택");
    expect(some).not.toContain('disabled=""');
  });

  it(`${BULK_DELETE_MAX}개를 고르면 더 고를 수 없다고 알린다`, () => {
    expect(bar({ selected: new Set(ids(49)) })).not.toContain("50개까지");
    expect(bar({ selected: new Set(ids(50)) })).toContain("한 번에 50개까지 지울 수 있어요");
  });

  it("삭제하는 동안은 버튼을 막고 진행을 보여 준다", () => {
    const html = bar({ selected: new Set(["a"]), pending: true });
    expect(html).toContain("삭제하는 중…");
    expect(html.match(/disabled=""/g)).toHaveLength(2);
  });

  it("실패하면 고른 수를 그대로 두고 오류 안내(다시 시도)를 보여 준다", () => {
    const html = bar({ selected: new Set(["a", "b"]), error: "server" });
    expect(html).toContain('role="alert"');
    expect(html).toContain("고른 기록은 그대로예요.");
    expect(html).toContain("다시 시도");
    expect(html).toContain("2개 선택");
    expect(bar({ selected: new Set(["a"]), error: "unauthorized" })).toContain('data-error-kind="unauthorized"');
  });

  it("선택 버튼은 기록이 있을 때만, 선택 모드에서는 취소", () => {
    const toggle = (selecting: boolean, hasItems: boolean) =>
      renderToStaticMarkup(
        createElement(SelectToggle, { state: { selecting, pending: false, start: noop, close: noop }, hasItems }),
      );
    expect(toggle(false, false)).toBe("");
    expect(toggle(false, true)).toContain("선택");
    expect(toggle(true, true)).toContain("취소");
  });
});
