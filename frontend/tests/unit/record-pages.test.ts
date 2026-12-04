import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LoadMoreButton, RecordsState } from "@/components/screens/my-report-screen";
import { ApiError } from "@/lib/api/errors";
import { findMock } from "@/lib/api/mock";
import {
  ALL_PAGE_SIZE,
  appendRecordPage,
  failRecordPage,
  hasMoreThan,
  initialRecordPage,
  isFirstLoad,
  MY_PAGE_FETCH_LIMIT,
  recordCountLabel,
  startRecordPage,
  type PageResponse,
} from "@/lib/record-pages";
import "@/lib/mock";

type Item = { id: string };
const page = (ids: string[], next: string | null, total = ids.length): PageResponse<Item> => ({
  items: ids.map((id) => ({ id })),
  next_cursor: next,
  total,
});

describe("기록 목록 쪽 상태 (SCRUM-249)", () => {
  it("받은 쪽을 이어 붙이고, 그 사이 늘어 겹친 항목은 한 번만 둔다", () => {
    let state = appendRecordPage(initialRecordPage<Item>(), page(["a", "b"], "2"));
    state = appendRecordPage(startRecordPage(state), page(["b", "c"], null));
    expect(state.items.map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(state).toMatchObject({ nextCursor: null, loading: false, error: null });
  });

  it("실패해도 받아 둔 항목과 커서는 남기고 오류 종류를 둔다", () => {
    const loaded = appendRecordPage(initialRecordPage<Item>(), page(["a"], "1"));
    const failed = failRecordPage(startRecordPage(loaded), new ApiError("server", 503, null));
    expect(failed).toMatchObject({ items: [{ id: "a" }], nextCursor: "1", total: 1, loading: false, error: "server" });
    expect(failRecordPage(loaded, new ApiError("unauthorized", 401, "unauthorized")).error).toBe("unauthorized");
  });

  it("건수는 받은 수가 아니라 전체 개수(total)다 (SCRUM-343)", () => {
    expect(recordCountLabel(appendRecordPage(initialRecordPage<Item>(), page(["a", "b", "c"], "3", 45)))).toBe("45건");
    expect(recordCountLabel(appendRecordPage(initialRecordPage<Item>(), page(["a", "b", "c", "d"], null)))).toBe("4건");
    expect(recordCountLabel(appendRecordPage(initialRecordPage<Item>(), page([], null)))).toBe("0건");
  });

  it("건수는 아직 받지 못했으면(처음 불러오는 중·첫 쪽 실패) 숨기고, 다음 쪽을 받는 동안은 그대로 둔다", () => {
    expect(recordCountLabel(initialRecordPage<Item>())).toBeNull();
    expect(recordCountLabel(failRecordPage(initialRecordPage<Item>(), new ApiError("server", 503, null)))).toBeNull();
    const loaded = appendRecordPage(initialRecordPage<Item>(), page(["a"], "1", 2));
    expect(recordCountLabel(startRecordPage(loaded))).toBe("2건");
  });

  it("전체가 보여 준 수보다 많을 때만 더 있다고 본다", () => {
    expect(hasMoreThan(initialRecordPage<Item>(), 3)).toBe(false);
    expect(hasMoreThan(appendRecordPage(initialRecordPage<Item>(), page(["a", "b", "c"], "3", 4)), 3)).toBe(true);
    expect(hasMoreThan(appendRecordPage(initialRecordPage<Item>(), page(["a", "b", "c"], null)), 3)).toBe(false);
  });

  it("마이페이지는 보여 줄 3개만, 전체 보기는 20개씩 받는다", () => {
    expect(MY_PAGE_FETCH_LIMIT).toBe(3);
    expect(ALL_PAGE_SIZE).toBe(20);
  });

  it("처음 불러오는 중(받은 항목 없음)일 때만 자리 표시를 그린다", () => {
    expect(isFirstLoad(initialRecordPage<Item>())).toBe(true);
    expect(isFirstLoad(startRecordPage(appendRecordPage(initialRecordPage<Item>(), page(["a"], "1"))))).toBe(false);
  });
});

describe("예시 응답(A10·A32)을 커서로 끝까지 넘긴다", () => {
  const walk = (path: string, limit: number) => {
    const handler = findMock("GET", path);
    if (!handler) throw new Error(`예시 응답 없음: ${path}`);
    let state = initialRecordPage<Item>();
    let cursor: string | null = null;
    let calls = 0;
    const totals: number[] = [];
    do {
      const query = new URLSearchParams({ limit: String(limit), ...(cursor ? { cursor } : {}) });
      const response = handler({
        method: "GET",
        path,
        query,
        body: undefined,
        authenticated: true,
      }) as PageResponse<Item>;
      state = appendRecordPage(state, response);
      totals.push(response.total);
      cursor = state.nextCursor;
      calls += 1;
    } while (cursor && calls < 50);
    return { state, calls, totals };
  };

  it.each(["/api/v1/diagnoses", "/api/v1/contracts"])(
    "%s: 1개씩 넘겨도 한 번에 받은 것과 같고 마지막에 커서가 없다. total 은 쪽마다 같고 전체 수와 같다",
    (path) => {
      const all = walk(path, 100);
      const oneByOne = walk(path, 1);
      expect(all.calls).toBe(1);
      expect(all.state.nextCursor).toBeNull();
      expect(oneByOne.state.items.map((i) => i.id)).toEqual(all.state.items.map((i) => i.id));
      expect(oneByOne.calls).toBe(all.state.items.length);
      expect(new Set(oneByOne.totals)).toEqual(new Set([all.state.items.length]));
      expect(oneByOne.state.total).toBe(all.state.items.length);
    },
  );

  it("로그인 전에는 401 이다", () => {
    const handler = findMock("GET", "/api/v1/diagnoses");
    expect(() =>
      handler?.({
        method: "GET",
        path: "/api/v1/diagnoses",
        query: new URLSearchParams(),
        body: undefined,
        authenticated: false,
      }),
    ).toThrow();
  });
});

describe("기록 목록 상태별 표시", () => {
  const noop = () => {};
  const state = (records: Parameters<typeof RecordsState>[0]["records"]) =>
    renderToStaticMarkup(
      createElement(
        RecordsState,
        { records, context: "진단 기록을 불러오지 못했어요.", empty: "EMPTY", onRetry: noop, onLogin: noop },
        "LIST",
      ),
    );

  it("처음 불러오는 중이면 자리 표시만", () => {
    const html = state({ items: [], loading: true, error: null });
    expect(html).toContain('role="status"');
    expect(html).not.toContain("LIST");
  });

  it("받은 것 없이 실패하면 오류 안내(다시 시도)", () => {
    const html = state({ items: [], loading: false, error: "server" });
    expect(html).toContain('role="alert"');
    expect(html).toContain("진단 기록을 불러오지 못했어요.");
    expect(html).toContain("다시 시도");
    expect(html).not.toContain("EMPTY");
  });

  it("로그인이 끝났으면(401) 로그인 버튼", () => {
    expect(state({ items: [], loading: false, error: "unauthorized" })).toContain('data-error-kind="unauthorized"');
  });

  it("빈 목록이면 빈 안내", () => {
    expect(state({ items: [], loading: false, error: null })).toBe("EMPTY");
  });

  it("받아 둔 항목이 있으면 목록, 다음 쪽이 실패하면 목록 아래에 오류 안내", () => {
    expect(state({ items: [{}], loading: false, error: null })).toBe("LIST");
    const html = state({ items: [{}], loading: false, error: "network" });
    expect(html.indexOf("LIST")).toBeLessThan(html.indexOf('role="alert"'));
  });

  it("더 불러오기는 다음 쪽이 있을 때만, 불러오는 동안은 눌리지 않고, 마지막·오류에서는 사라진다", () => {
    const button = (records: Parameters<typeof LoadMoreButton>[0]["records"]) =>
      renderToStaticMarkup(createElement(LoadMoreButton, { records, onLoadMore: noop }));
    expect(button({ nextCursor: "20", loading: false, error: null })).toContain("더 불러오기");
    const loading = button({ nextCursor: "20", loading: true, error: null });
    expect(loading).toMatch(/^<button[^>]*disabled=""/);
    expect(loading).toContain('data-mini-mascot="hop"');
    expect(loading).toMatch(/<\/svg>불러오는 중…/);
    expect(button({ nextCursor: null, loading: false, error: null })).toBe("");
    expect(button({ nextCursor: "20", loading: false, error: "server" })).toBe("");
  });
});
