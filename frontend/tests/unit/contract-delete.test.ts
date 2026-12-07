import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ContractDeleteButton, ContractDeletedView } from "@/components/screens/contract-delete";
import { ContractAnalysisStatus } from "@/components/screens/contract-progress";
import { deleteContract, type ContractDetail, type ContractList } from "@/lib/api/contracts";
import { ApiError, errorKindFromStatus } from "@/lib/api/errors";
import { findMock, type HttpMethod } from "@/lib/api/mock";
import {
  ANALYSIS_DELETION_TARGETS,
  CONTRACT_DELETION_TARGETS,
  contractDeleteConfirm,
  contractDeleteFailure,
  isUnanalyzed,
} from "@/lib/contract-delete";
import { IDLE_POLL, pollDelayMs, startContractPolling, type PollState } from "@/lib/contract-progress";
import { SAMPLE_PROGRESS_IDS } from "@/lib/mock/contract-progress";
import {
  resetSampleContracts,
  sampleContractDetail,
  SAMPLE_CONTRACT_ID,
  SAMPLE_UNLINKED_CONTRACT_ID,
} from "@/lib/mock/contracts";
import "@/lib/mock";

// 휴지통은 기록 목록에서 연 경우(`from=records`)에만 보인다. 테스트마다 바꾼다
const origin = vi.hoisted(() => ({ fromRecords: true }));
vi.mock("@/components/screens/use-from-records", () => ({ useFromRecords: () => origin.fromRecords }));

const apiError = (status: number) => new ApiError(errorKindFromStatus(status), status);

function mock<T>(method: HttpMethod, path: string, authenticated = true): T {
  const handler = findMock(method, path);
  if (!handler) throw new Error(`${method} ${path} 예시가 없다`);
  return handler({ method, path, query: new URLSearchParams(), body: undefined, authenticated }) as T;
}

const detailPath = (id: string) => `/api/v1/contracts/${id}`;

afterEach(() => {
  resetSampleContracts();
  vi.unstubAllEnvs();
});

describe("S08 계약 삭제 (A19, 스펙 specs/session-privacy R4·R6)", () => {
  it("예시 응답에서 삭제는 완료(204)로 끝난다", () => {
    expect(mock("DELETE", detailPath(SAMPLE_CONTRACT_ID))).toBeNull();
  });

  it("삭제한 계약은 조회·재삭제가 404 이고 목록(A32)에서 빠진다", () => {
    const before = mock<ContractList>("GET", "/api/v1/contracts").items.map((item) => item.id);
    expect(before).toContain(SAMPLE_CONTRACT_ID);

    mock("DELETE", detailPath(SAMPLE_CONTRACT_ID));

    expect(() => mock("GET", detailPath(SAMPLE_CONTRACT_ID))).toThrow(expect.objectContaining({ status: 404 }));
    expect(() => mock("DELETE", detailPath(SAMPLE_CONTRACT_ID))).toThrow(expect.objectContaining({ status: 404 }));
    const after = mock<ContractList>("GET", "/api/v1/contracts").items.map((item) => item.id);
    expect(after).toEqual(before.filter((id) => id !== SAMPLE_CONTRACT_ID));
    expect(mock<ContractDetail>("GET", detailPath(SAMPLE_UNLINKED_CONTRACT_ID)).id).toBe(SAMPLE_UNLINKED_CONTRACT_ID);
  });

  it("예시 응답도 로그인하지 않으면 401 이다", () => {
    expect(() => mock("DELETE", detailPath(SAMPLE_CONTRACT_ID), false)).toThrow(
      expect.objectContaining({ status: 401 }),
    );
  });

  it("deleteContract 는 서버에 DELETE 를 보내고 204 를 완료, 202 를 처리 중으로 바꾼다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "live");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ status: "deleting" }, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(deleteContract(SAMPLE_CONTRACT_ID)).resolves.toBe("done");
      await expect(deleteContract(SAMPLE_CONTRACT_ID)).resolves.toBe("deleting");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(detailPath(SAMPLE_CONTRACT_ID));
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "DELETE" });
  });

  it("404 는 삭제를 마친 화면, 나머지는 다시 시도할 수 있는 오류로 본다", () => {
    expect(contractDeleteFailure(apiError(404))).toEqual({ kind: "deleted", result: "gone" });
    expect(contractDeleteFailure(apiError(403))).toEqual({ kind: "error", error: "server" });
    expect(contractDeleteFailure(apiError(429))).toEqual({ kind: "error", error: "server" });
    expect(contractDeleteFailure(apiError(503))).toEqual({ kind: "error", error: "server" });
    expect(contractDeleteFailure(new TypeError("fetch failed"))).toEqual({ kind: "error", error: "network" });
  });

  it("삭제 버튼을 보여 주고 확인 창의 삭제 대상을 정해 둔다", () => {
    const html = renderToStaticMarkup(
      createElement(ContractDeleteButton, { contractId: SAMPLE_CONTRACT_ID, status: "confirmed", onDeleted: vi.fn() }),
    );
    expect(html).toContain("이 계약 기록 삭제");
    expect(CONTRACT_DELETION_TARGETS).toHaveLength(3);
  });

  it("아이콘 모양은 글자 없이 접근성 이름만 가진 작은 버튼이다 (SCRUM-381)", () => {
    const html = renderToStaticMarkup(
      createElement(ContractDeleteButton, {
        contractId: SAMPLE_CONTRACT_ID,
        status: "confirmed",
        variant: "icon",
        onDeleted: vi.fn(),
      }),
    );
    expect(html).toContain('aria-label="이 계약 기록 삭제"');
    expect(html).not.toContain(">이 계약 기록 삭제<");
  });

  it.each([
    ["done", "계약 기록을 삭제했어요"],
    ["deleting", "삭제 처리 중"],
    ["gone", "이미 삭제된 계약이에요"],
  ] as const)("삭제 뒤 화면(%s)은 결과와 다음 행동을 보여 준다", (result, title) => {
    const html = renderToStaticMarkup(
      createElement(ContractDeletedView, {
        frame: { title: "계약 조건을 반영한 손익", step: 2 },
        result,
        onUploadNew: vi.fn(),
      }),
    );
    expect(html).toContain(title);
    // 계약서 기록 보기는 계약서 탭의 계약서 검토 전체로 간다
    expect(html).toContain('href="/contract/records"');
    expect(html).toContain("새로 올리기");
  });
});

const unfinished = (status: "processing" | "failed"): ContractDetail => ({
  ...sampleContractDetail(),
  status,
  step: status === "processing" ? "ocr" : null,
  error_code: status === "failed" ? "unreadable" : null,
  terms: [],
  findings: [],
});

describe("분석 중·실패 화면의 계약 삭제 (A19, 스펙 specs/session-privacy R5)", () => {
  const view = (detail: ContractDetail, poll: PollState = IDLE_POLL) =>
    renderToStaticMarkup(
      createElement(ContractAnalysisStatus, {
        detail,
        poll,
        onCheck: vi.fn(),
        onReupload: vi.fn(),
        onDeleteBusyChange: vi.fn(),
        onDeleted: vi.fn(),
      }),
    );

  it.each(["processing", "failed"] as const)("%s 화면에 삭제 버튼을 둔다", (status) => {
    expect(view(unfinished(status))).toContain("이 계약 기록 삭제");
    expect(isUnanalyzed(status)).toBe(true);
  });

  it("기록 목록에서 연 게 아니면 휴지통을 두지 않는다", () => {
    origin.fromRecords = false;
    try {
      expect(view(unfinished("processing"))).not.toContain("이 계약 기록 삭제");
    } finally {
      origin.fromRecords = true;
    }
  });

  it("자동 확인을 멈춘 화면에도 삭제 버튼이 있다", () => {
    const html = view(unfinished("processing"), { slow: true, notice: "too_long" });
    expect(html).toContain("다시 확인");
    expect(html).toContain("이 계약 기록 삭제");
  });

  it("확인 창은 아직 없는 비교 대신 원본과 분석 기록을 지운다고 알린다", () => {
    expect(contractDeleteConfirm("processing").description).toContain("진행 중인 분석을 취소해요");
    expect(contractDeleteConfirm("processing").targets).toBe(ANALYSIS_DELETION_TARGETS);
    expect(contractDeleteConfirm("failed").description).not.toContain("분석을 취소");
    expect(contractDeleteConfirm("failed").targets).toBe(ANALYSIS_DELETION_TARGETS);
    for (const status of ["needs_review", "confirmed"] as const) {
      expect(contractDeleteConfirm(status).targets).toBe(CONTRACT_DELETION_TARGETS);
      expect(isUnanalyzed(status)).toBe(false);
    }
  });

  it.each([SAMPLE_PROGRESS_IDS.stuck, SAMPLE_PROGRESS_IDS.alreadyFailed])(
    "예시의 분석 중·실패 계약(%s)도 삭제하면 404 다",
    (id) => {
      expect(["processing", "failed"]).toContain(mock<ContractDetail>("GET", detailPath(id)).status);
      mock("DELETE", detailPath(id));
      expect(() => mock("GET", detailPath(id))).toThrow(expect.objectContaining({ status: 404 }));
    },
  );
});

describe("삭제하는 동안의 상태 조회", () => {
  beforeEach(() => vi.useFakeTimers({ now: 0 }));
  afterEach(() => vi.useRealTimers());

  const interval = pollDelayMs(0);

  function start(load: (signal: AbortSignal) => Promise<ContractDetail>) {
    const handlers = { onDetail: vi.fn(), onState: vi.fn(), onFailure: vi.fn() };
    return { ...handlers, poller: startContractPolling({ load, ...handlers }) };
  }

  it("멈춘 동안에는 조회하지 않고 `다시 확인`도 무시한다", async () => {
    const load = vi.fn(async () => unfinished("processing"));
    const { poller } = start(load);

    poller.pause();
    poller.checkNow();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(load).not.toHaveBeenCalled();
    poller.stop();
  });

  it("보낸 조회는 취소하고 늦게 온 응답은 화면에 쓰지 않는다", async () => {
    let finish: (detail: ContractDetail) => void = () => {};
    const signals: AbortSignal[] = [];
    const load = vi.fn((signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<ContractDetail>((resolve) => (finish = resolve));
    });
    const { poller, onDetail, onFailure } = start(load);
    await vi.advanceTimersByTimeAsync(interval);

    poller.pause();
    finish(sampleContractDetail());
    await vi.advanceTimersByTimeAsync(60_000);

    expect(signals[0]?.aborted).toBe(true);
    expect(onDetail).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(1);
    poller.stop();
  });

  it("삭제하지 못하면 바로 다시 조회하고 자동 조회를 이어 간다", async () => {
    const load = vi.fn(async () => unfinished("processing"));
    const { poller, onDetail } = start(load);

    poller.pause();
    poller.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(interval);

    expect(load).toHaveBeenCalledTimes(2);
    expect(onDetail).toHaveBeenCalledTimes(2);
    poller.stop();
  });

  it("삭제에 성공해 조회를 끝낸 뒤에는 resume 해도 조회하지 않는다", async () => {
    const load = vi.fn(async () => unfinished("processing"));
    const { poller } = start(load);

    poller.pause();
    poller.stop();
    poller.resume();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(load).not.toHaveBeenCalled();
  });

  it("자동 조회를 멈춘 상태였다면 resume 해도 사용자를 기다린다", async () => {
    const load = vi.fn(async (): Promise<ContractDetail> => {
      throw apiError(503);
    });
    const { poller, onState } = start(load);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ notice: "unreachable" }));
    const calls = load.mock.calls.length;

    poller.pause();
    poller.resume();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(load).toHaveBeenCalledTimes(calls);
    poller.stop();
  });
});
