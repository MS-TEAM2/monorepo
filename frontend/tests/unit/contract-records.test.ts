import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ContractRecordListView, ProcessingContractView } from "@/components/screens/contract-record-list";
import { listContracts, type ContractDetail, type ContractList, type ContractListItem } from "@/lib/api/contracts";
import { ApiError, errorKindFromStatus } from "@/lib/api/errors";
import { findMock, type HttpMethod } from "@/lib/api/mock";
import {
  appendContractPage,
  CONTRACT_PAGE_SIZE,
  contractListFailure,
  contractRecordHref,
  contractStageAfterNavigation,
  failContractPage,
  findProcessingContract,
  INITIAL_CONTRACT_LIST,
  showsContractRecords,
  startContractPage,
  type ContractListState,
} from "@/lib/contract-records";
import { buildTermsRequest } from "@/lib/contract-terms";
import { SAMPLE_PROGRESS_IDS } from "@/lib/mock/contract-progress";
import { resetSampleContracts, SAMPLE_CONTRACT_ID, SAMPLE_UNLINKED_CONTRACT_ID } from "@/lib/mock/contracts";
import { SAMPLE_OTHER_DIAGNOSIS_ID } from "@/lib/mock/diagnoses";
import { createContractFields } from "@/lib/mock/startup/data";
import type { ContractStage } from "@/lib/mock/startup/types";
import { daysLeft } from "@/lib/my-report-view";

const apiError = (status: number, code: string | null = null) =>
  new ApiError(errorKindFromStatus(status), status, code);

const item = (id: string, patch: Partial<ContractListItem> = {}): ContractListItem => ({
  id,
  status: "needs_review",
  source: "upload",
  diagnosis: null,
  created_at: "2026-11-30T00:00:00Z",
  expires_at: "2026-12-30T00:00:00Z",
  ...patch,
});

/** 예시 응답을 로그인한 사용자로 부른다 */
function mock<T>(method: HttpMethod, path: string, { body, query = "", authenticated = true }: MockOptions = {}): T {
  const handler = findMock(method, path);
  if (!handler) throw new Error(`${method} ${path} 예시가 없다`);
  return handler({ method, path, query: new URLSearchParams(query), body, authenticated }) as T;
}
type MockOptions = { body?: unknown; query?: string; authenticated?: boolean };

const list = (query = "") => mock<ContractList>("GET", "/api/v1/contracts", { query });

beforeEach(() => resetSampleContracts());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("목록을 보여 주는 때", () => {
  it("올리기 단계이고 연결할 진단이 없을 때만 보여 준다", () => {
    expect(showsContractRecords("upload", "")).toBe(true);
    expect(showsContractRecords("upload", "?diagnosis=<bad>")).toBe(true);
    expect(showsContractRecords("upload", "?diagnosis=diag_1")).toBe(false);
  });

  it("주소를 읽기 전에는 보여 주지 않는다", () => {
    expect(showsContractRecords("upload", null)).toBe(false);
  });

  it.each(["review", "result"] as const)("%s 단계에서는 보던 화면을 둔다", (stage) => {
    expect(showsContractRecords(stage, "")).toBe(false);
  });
});

describe("계약서 화면을 떠났다 돌아올 때의 단계", () => {
  /** 한 번의 이동 뒤 단계와, 그 단계로 하단 탭(/contract) 에 돌아왔을 때 기록 목록이 보이는지 */
  const leaveAndReturn = (stage: ContractStage, to: string) => {
    const left = contractStageAfterNavigation(stage, "/contract", to);
    const back = contractStageAfterNavigation(left, to, "/contract");
    return { left, back, listShown: showsContractRecords(back, "") };
  };

  it("기록을 다시 열어 본 결과·조건 확인은 다른 탭으로 가면 올리기로 돌아가 목록이 보인다", () => {
    for (const stage of ["result", "review"] as const) {
      expect(leaveAndReturn(stage, "/explore")).toEqual({ left: "upload", back: "upload", listShown: true });
      expect(leaveAndReturn(stage, "/saved").listShown).toBe(true);
    }
  });

  it("올리기 단계(분석 중·실패 포함)는 다른 탭에 다녀와도 그대로다", () => {
    expect(leaveAndReturn("upload", "/explore")).toEqual({ left: "upload", back: "upload", listShown: true });
  });

  it("다른 화면에서 단계를 정하고 들어오면 그 단계를 둔다 (분석기록 다시 열기·예시 보기)", () => {
    expect(contractStageAfterNavigation("result", "/explore", "/contract")).toBe("result");
    expect(contractStageAfterNavigation("review", "/contract/review", "/contract")).toBe("review");
    expect(contractStageAfterNavigation("result", "/contract/result", "/contract/")).toBe("result");
  });

  it("계약서 화면 안에서는 바꾸지 않는다 (끝의 / 는 같은 화면)", () => {
    expect(contractStageAfterNavigation("result", "/contract", "/contract")).toBe("result");
    expect(contractStageAfterNavigation("review", "/contract/", "/contract")).toBe("review");
  });

  it("계약서 화면에서 조건 확인(S07)·결과(S08) 주소로 가도 떠난 것으로 본다", () => {
    expect(contractStageAfterNavigation("result", "/contract", "/contract/review")).toBe("upload");
    expect(contractStageAfterNavigation("review", "/contract/", "/contract/result")).toBe("upload");
  });

  it("첫 렌더(직접 진입·새로고침)는 바꾸지 않고, 처음 단계인 올리기에서 목록을 보여 준다", () => {
    expect(contractStageAfterNavigation("upload", null, "/contract")).toBe("upload");
    expect(contractStageAfterNavigation("result", null, "/contract")).toBe("result");
    expect(showsContractRecords("upload", "")).toBe(true);
  });

  it("진단 ID 를 갖고 돌아오면 단계가 올리기여도 목록은 보이지 않는다", () => {
    const { back } = leaveAndReturn("result", "/report");
    expect(back).toBe("upload");
    expect(showsContractRecords(back, "?diagnosis=diag_1")).toBe(false);
  });
});

describe("다시 열기", () => {
  it.each(["processing", "needs_review", "failed"] as const)("%s 계약은 조건 확인(S07)에서 연다", (status) => {
    expect(contractRecordHref({ id: "ct_1", status })).toBe("/contract/review?id=ct_1&from=records");
  });

  it("확인을 마친 계약은 반영 결과(S08)에서 연다", () => {
    expect(contractRecordHref({ id: "ct_1", status: "confirmed" })).toBe("/contract/result?id=ct_1&from=records");
  });
});

describe("페이지 이어 받기", () => {
  const first = appendContractPage(INITIAL_CONTRACT_LIST, {
    items: [item("a"), item("b")],
    next_cursor: "c1",
    total: 3,
  });

  it("받은 순서대로 이어 붙이고 겹친 항목은 한 번만 둔다", () => {
    const next = appendContractPage(startContractPage(first), {
      items: [item("b"), item("c")],
      next_cursor: null,
      total: 3,
    });

    expect(next.items.map((record) => record.id)).toEqual(["a", "b", "c"]);
    expect(next).toMatchObject({ nextCursor: null, loading: false, failure: null });
  });

  it("실패하면 받아 둔 항목과 커서를 남기고, 다시 시작하면 사유를 지운다", () => {
    const failed = failContractPage(startContractPage(first), apiError(503));

    expect(failed.items).toEqual(first.items);
    expect(failed).toMatchObject({ nextCursor: "c1", loading: false });
    expect(failed.failure?.title).toContain("불러올 수 없어요");
    expect(startContractPage(failed)).toMatchObject({ loading: true, failure: null });
  });

  it.each([
    [apiError(503, "service_unavailable"), "불러올 수 없어요"],
    [apiError(429), "요청이 많아요"],
    [apiError(403, "terms_not_agreed"), "약관 동의"],
    [new ApiError("network", null), "인터넷 연결"],
    [apiError(500), "잠시 후"],
  ])("실패 사유를 알린다: %s", (error, title) => {
    expect(contractListFailure(error).title).toContain(title);
  });
});

describe("A32 호출", () => {
  it("limit·cursor 를 쿼리로 보낸다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "live");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [], next_cursor: null })));
    vi.stubGlobal("fetch", fetchMock);

    await listContracts({ limit: CONTRACT_PAGE_SIZE, cursor: "c1" });

    expect(fetchMock.mock.calls[0]?.[0]).toMatch(/\/api\/v1\/contracts\?limit=3&cursor=c1$/);
  });

  it("503 은 예시 기록으로 바꾸지 않고 실패로 던진다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "live");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: "service_unavailable" }), { status: 503 })),
    );

    await expect(listContracts()).rejects.toMatchObject({ status: 503 });
  });
});

describe("A32 예시 응답", () => {
  it("최근순으로 연결·연결 없음·분석 중·실패 계약을 준다", () => {
    const { items, next_cursor } = list();

    expect(next_cursor).toBeNull();
    expect(items.map((record) => [record.id, record.status, record.diagnosis !== null])).toEqual([
      [SAMPLE_PROGRESS_IDS.stuck, "processing", true],
      [SAMPLE_CONTRACT_ID, "needs_review", true],
      [SAMPLE_UNLINKED_CONTRACT_ID, "needs_review", false],
      [SAMPLE_PROGRESS_IDS.alreadyFailed, "failed", true],
    ]);
    const dates = items.map((record) => record.created_at);
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it("열었을 때의 A16 과 상태·날짜가 같다", () => {
    for (const record of list().items) {
      const detail = mock<ContractDetail>("GET", `/api/v1/contracts/${record.id}`);
      expect(detail).toMatchObject({
        status: record.status,
        created_at: record.created_at,
        expires_at: record.expires_at,
      });
    }
  });

  it("커서로 다음 쪽을 이어 받는다", () => {
    const first = list(`limit=${CONTRACT_PAGE_SIZE}`);
    const second = list(`limit=${CONTRACT_PAGE_SIZE}&cursor=${first.next_cursor}`);

    expect(first.items).toHaveLength(3);
    expect(second.items).toHaveLength(1);
    expect(second.next_cursor).toBeNull();
  });

  it("로그인이 없으면 401, 커서가 틀리면 422 다", () => {
    expect(() => mock("GET", "/api/v1/contracts", { authenticated: false })).toThrow(
      expect.objectContaining({ status: 401 }),
    );
    expect(() => list("cursor=bad")).toThrow(expect.objectContaining({ status: 422 }));
  });

  it("A17 확인과 A33 연결·해제를 목록에 반영한다", () => {
    const fields = createContractFields().map((field) =>
      ["rent", "start", "end"].includes(field.key) ? { ...field, ok: true } : field,
    );
    const path = `/api/v1/contracts/${SAMPLE_UNLINKED_CONTRACT_ID}`;
    const record = () => list().items.find((entry) => entry.id === SAMPLE_UNLINKED_CONTRACT_ID);

    mock("PATCH", `${path}/terms`, { body: buildTermsRequest(fields).body });
    mock("PATCH", `${path}/diagnosis`, {
      body: { diagnosis_id: SAMPLE_OTHER_DIAGNOSIS_ID, same_place_confirmed: true },
    });
    expect(record()).toMatchObject({ status: "confirmed", diagnosis: { category_id: "korean" } });

    mock("PATCH", `${path}/diagnosis`, { body: { diagnosis_id: null } });
    expect(record()?.diagnosis).toBeNull();
  });
});

describe("기록 목록 화면", () => {
  const render = (state: Partial<ContractListState>) =>
    renderToStaticMarkup(
      createElement(ContractRecordListView, {
        ...INITIAL_CONTRACT_LIST,
        loading: false,
        ...state,
        now: new Date("2026-12-01T00:00:00Z"),
        retry: vi.fn(),
      }),
    ).replaceAll("<!-- -->", "");

  it("상태·연결한 진단·남은 날수와 다시 여는 주소를 보여 준다", () => {
    const html = render({
      items: [
        item("ct_1", {
          status: "confirmed",
          diagnosis: { id: "d1", address: "서울 마포구 양화로 160", category_id: "cafe" },
        }),
        item("ct_2", { status: "failed" }),
      ],
    });

    for (const text of ["확인 완료", "임대차 계약서 · 카페", "서울 마포구 양화로 160", "29일 뒤 삭제"]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('href="/contract/result?id=ct_1&amp;from=records"');
    expect(html).toContain('href="/contract/review?id=ct_2&amp;from=records"');
    expect(html).toContain("분석 실패");
    expect(html).toContain("진단 연결 없음");
    // 올리기는 바로 위 업로드 칸에서 한다. 기록 목록에는 새로 올리기 버튼을 두지 않는다 (SCRUM-372)
    expect(html).not.toContain("새로 올리기");
    expect(html).not.toContain("더 보기");
    expect(html).not.toContain("예시 데이터");
  });

  it("비었을 때와 불러오는 중을 구분한다", () => {
    expect(render({})).toContain("아직 검토한 계약서가 없어요");
    const loading = render({ loading: true });
    expect(loading).toContain("불러오는 중");
    expect(loading).not.toContain("아직 검토한 계약서가 없어요");
  });

  it("실패하면 빈 목록이라 하지 않고 다시 불러오기를 둔다", () => {
    const html = render({ failure: contractListFailure(apiError(503)) });

    expect(html).toContain("다시 불러오기");
    expect(html).not.toContain("아직 검토한 계약서가 없어요");
  });

  it("기록이 하나만 있어도 더 보기 대신 제목 줄에 계약서 검토 전체로 가는 전체 보기를 둔다", () => {
    const html = render({ items: [item("ct_1")], nextCursor: null });

    expect(html).toContain("전체 보기");
    expect(html).toContain('href="/contract/records"');
    expect(html).not.toContain("더 보기");
    expect(html.indexOf("전체 보기")).toBeLessThan(html.indexOf('href="/contract/review'));
  });

  it("기록이 없으면 전체 보기를 두지 않는다", () => {
    expect(render({ items: [], nextCursor: null, loading: false })).not.toContain("전체 보기");
  });

  it("삭제까지 남은 날수는 0 아래로 내려가지 않는다", () => {
    expect(daysLeft("2026-11-01T00:00:00Z", new Date("2026-12-01T00:00:00Z"))).toBe(0);
  });
});

describe("A15 409 분석 중 안내", () => {
  const render = (lookup: Parameters<typeof ProcessingContractView>[0]["lookup"]) =>
    renderToStaticMarkup(createElement(ProcessingContractView, { lookup, onRetry: vi.fn() }));

  it("목록에서 분석 중인 계약을 찾는다", () => {
    expect(findProcessingContract([item("a"), item("b", { status: "processing" })])?.id).toBe("b");
    expect(findProcessingContract([item("a")])).toBeNull();
  });

  it("찾으면 그 계약의 진행 화면으로, 못 찾으면 다시 확인으로 안내한다", () => {
    expect(render({ kind: "found", id: "ct_9" })).toContain('href="/contract/review?id=ct_9"');
    expect(render({ kind: "missing" })).toContain("다시 확인하기");
    expect(render({ kind: "loading" })).toContain("찾는 중");
  });
});
