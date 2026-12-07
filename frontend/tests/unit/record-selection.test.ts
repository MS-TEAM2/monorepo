import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import { RecordDeleteTools } from "@/components/screens/record-bulk-delete";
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
  togglePageSelection,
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
  type ToolsState = Parameters<typeof RecordDeleteTools>[0]["state"];
  /** selected 로 고른 수·최대 여부를 정한다. 이 쪽을 모두 골랐는지는 all 로 넘긴다 */
  const tools = (
    { selected = new Set<string>(), ...overrides }: Partial<ToolsState> & { selected?: Selection } = {},
    hasItems = true,
  ) =>
    renderToStaticMarkup(
      createElement(RecordDeleteTools, {
        state: {
          noun: "진단",
          selecting: true,
          all: false,
          count: selected.size,
          full: isSelectionFull(selected),
          confirming: false,
          pending: false,
          error: null,
          start: noop,
          close: noop,
          toggleAll: noop,
          setConfirming: noop,
          run: noop,
          ...overrides,
        },
        hasItems,
        onLogin: noop,
      }),
    );

  it("선택 삭제는 기록이 있을 때만, 누르면 전체 선택·삭제·취소가 된다", () => {
    expect(tools({ selecting: false }, false)).toBe("");
    const idle = tools({ selecting: false });
    expect(idle).toContain("선택 삭제");
    expect(idle).not.toContain("전체 선택");
    const selecting = tools();
    expectInOrder(selecting, ["전체 선택", "삭제", "취소"]);
    expect(tools({ all: true, count: 3 })).toContain("전체 해제");
  });

  it("하나도 안 골랐으면 삭제를 막고, 고르면 수를 함께 보여 준다", () => {
    expect(tools().match(/disabled=""/g)).toHaveLength(1);
    const some = tools({ selected: new Set(["a", "b"]) });
    expect(some).toContain("삭제(2)");
    expect(some).not.toContain('disabled=""');
  });

  it(`${BULK_DELETE_MAX}개를 고르면 더 고를 수 없다고 알린다`, () => {
    expect(tools({ selected: new Set(ids(49)) })).not.toContain("50개까지");
    expect(tools({ selected: new Set(ids(50)) })).toContain("한 번에 50개까지 지울 수 있어요");
  });

  it("삭제하는 동안은 버튼을 막고 진행을 보여 준다", () => {
    const html = tools({ selected: new Set(["a"]), pending: true });
    expect(html).toContain("삭제하는 중…");
    expect(html.match(/disabled=""/g)).toHaveLength(3);
  });

  it("실패하면 고른 수를 그대로 두고 오류 안내(다시 시도)를 보여 준다", () => {
    const html = tools({ selected: new Set(["a", "b"]), error: "server" });
    expect(html).toContain('role="alert"');
    expect(html).toContain("고른 기록은 그대로예요.");
    expect(html).toContain("다시 시도");
    expect(html).toContain("삭제(2)");
    expect(tools({ selected: new Set(["a"]), error: "unauthorized" })).toContain('data-error-kind="unauthorized"');
  });

  it("이 쪽을 모두 고르면 고른 수만큼만 삭제한다", () => {
    const html = tools({ all: true, selected: new Set(ids(10)) });
    expect(html).toContain("전체 해제");
    expect(html).toContain("삭제(10)");
  });
});

/** 글자가 이 순서로 나오는지 */
function expectInOrder(html: string, parts: readonly string[]) {
  const positions = parts.map((part) => html.indexOf(part));
  expect(positions.every((position) => position >= 0)).toBe(true);
  expect([...positions].sort((x, y) => x - y)).toEqual(positions);
}

describe("전체 선택은 보고 있는 쪽만", () => {
  const page = ["p1", "p2", "p3"];

  it("이 쪽 기록만 고르고 다른 쪽 기록은 고르지 않는다", () => {
    expect([...togglePageSelection(new Set(), page)]).toEqual(page);
  });

  it("이 쪽을 모두 골랐으면 이 쪽만 풀고 다른 쪽에서 고른 것은 남긴다", () => {
    const next = togglePageSelection(new Set(["other", ...page]), page);
    expect([...next]).toEqual(["other"]);
  });

  it("일부만 골랐으면 나머지를 더한다", () => {
    expect([...togglePageSelection(new Set(["p2"]), page)].sort()).toEqual(page);
  });

  it(`${BULK_DELETE_MAX}개를 넘겨 고르지 않는다`, () => {
    const before = new Set(Array.from({ length: 49 }, (_, index) => `x${index}`));
    expect(togglePageSelection(before, page).size).toBe(BULK_DELETE_MAX);
  });

  it("쪽에 기록이 없으면 그대로 둔다", () => {
    const before = new Set(["a"]);
    expect(togglePageSelection(before, [])).toBe(before);
  });
});
