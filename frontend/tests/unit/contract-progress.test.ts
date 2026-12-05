import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Mascot } from "@/components/mascot";
import { ContractAnalysisStatus } from "@/components/screens/contract-progress";
import { ProgressSteps } from "@/components/screens/diagnosis-progress";
import type { ContractDetail } from "@/lib/api/contracts";
import { ApiError, errorKindFromStatus } from "@/lib/api/errors";
import { findMock } from "@/lib/api/mock";
import {
  ANALYSIS_STEP_DETAILS,
  ANALYSIS_STEP_LABELS,
  doneSteps,
  failureGuide,
  IDLE_POLL,
  isTransientError,
  originalNotice,
  POLL_LIMIT_MS,
  pollDelayMs,
  REQUEST_TIMEOUT_MS,
  retryDelayMs,
  startContractPolling,
  type ContractErrorCode,
  type ContractPoller,
  type PollState,
} from "@/lib/contract-progress";
import { SAMPLE_PROGRESS_IDS, SAMPLE_STEP_MS } from "@/lib/mock/contract-progress";
import { resetSampleContracts, sampleContractDetail } from "@/lib/mock/contracts";

const ERROR_CODES: readonly ContractErrorCode[] = [
  "unreadable",
  "not_contract",
  "masking_failed",
  "analysis_failed",
  "service_unavailable",
  "timeout",
];

const apiError = (status: number | null) => new ApiError(errorKindFromStatus(status), status);

const processing = (patch: Partial<ContractDetail> = {}): ContractDetail => ({
  ...sampleContractDetail(),
  status: "processing",
  step: "ocr",
  terms: [],
  findings: [],
  original_deleted: false,
  ...patch,
});

const failed = (error_code: ContractErrorCode | null, original_deleted = true): ContractDetail =>
  processing({ status: "failed", step: null, error_code, original_deleted });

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

/** 글자들이 이 순서로 나오는지 */
function expectInOrder(html: string, texts: string[]) {
  const positions = texts.map((text) => html.indexOf(text));
  expect(positions).not.toContain(-1);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
}

describe("분석 단계 표시", () => {
  it.each([
    ["ocr", 1, "글자 인식"],
    ["masking", 2, "개인정보 가리기"],
    ["analysis", 3, "조항 분석"],
    ["deletion", 4, "원본 삭제"],
  ] as const)("%s 단계면 앞 단계는 완료, 해당 단계는 진행 중이다", (step, done, label) => {
    const html = view(processing({ step }));

    expect(doneSteps(step)).toBe(done);
    expect(html).toContain(`${label} 단계예요`);
    expect(html.match(/ 완료<\/span>/g)).toHaveLength(done);
    expect(html.match(/ 진행 중<\/span>/g)).toHaveLength(1);
    expect(html.match(/ 대기<\/span>/g) ?? []).toHaveLength(4 - done);
  });

  it("업로드 완료를 포함해 다섯 줄이다", () => {
    expectInOrder(
      view(processing()),
      [...ANALYSIS_STEP_LABELS].map((label) => `${label}<span`),
    );
    expect(view(processing()).match(/ (완료|진행 중|대기)<\/span>/g)).toHaveLength(5);
  });

  it("step 이 비었으면 업로드만 끝난 것으로 본다", () => {
    expect(doneSteps(null)).toBe(1);
  });

  it("자동 조회 중에는 다시 확인 버튼을 두지 않는다", () => {
    expect(view(processing())).not.toContain("다시 확인</button>");
    expect(view(processing(), { slow: true, notice: null })).toContain("평소보다 오래 걸리고 있어요");
    expect(view(processing(), { slow: false, notice: "retrying" })).not.toContain("다시 확인</button>");
  });

  it.each(["unreachable", "too_long"] as const)("%s 면 자동 확인을 멈췄다고 알리고 버튼을 둔다", (notice) => {
    const html = view(processing(), { slow: false, notice });

    expect(html).toContain("자동 확인을 멈췄어요");
    expect(html).toContain("다시 확인</button>");
    expect(html).not.toContain("자동으로 확인해요");
  });
});

describe("기다리는 동안의 안내와 움직임", () => {
  it("안내 문구는 단계 이름과 같은 수다", () => {
    expect(ANALYSIS_STEP_DETAILS).toHaveLength(ANALYSIS_STEP_LABELS.length);
  });

  it.each([
    ["ocr", 1],
    ["masking", 2],
    ["analysis", 3],
    ["deletion", 4],
  ] as const)("%s 단계면 그 단계의 안내를 상태 영역 안에 보여 준다", (step, index) => {
    const html = view(processing({ step }));
    const status = html.slice(html.indexOf('role="status"'), html.indexOf("</div>", html.indexOf('role="status"')));

    expect(status).toContain(`${ANALYSIS_STEP_LABELS[index]} 단계예요`);
    expect(status).toContain(ANALYSIS_STEP_DETAILS[index]);
  });

  it("개인정보 단계 안내는 외부 AI에 가린 글만 보낸다는 동의 문구의 사실을 따른다", () => {
    expect(ANALYSIS_STEP_DETAILS[2]).toContain("가린 글만 보내요");
  });

  it.each([IDLE_POLL, { slow: true, notice: null }, { slow: false, notice: "retrying" }] as const)(
    "자동 확인 중(%o)이면 마스코트·점·진행 막대가 움직인다",
    (poll) => {
      const html = view(processing(), poll);

      expect(html).toContain("data-mascot-animated");
      expect(html.match(/data-loading-dot/g)).toHaveLength(3);
      expect(html.match(/data-loading-bar/g)).toHaveLength(1);
    },
  );

  it.each(["unreachable", "too_long"] as const)("%s 로 자동 확인이 멈추면 움직임도 멈춘다", (notice) => {
    const html = view(processing(), { slow: false, notice });

    expect(html).not.toContain("data-mascot-animated");
    expect(html).not.toContain("data-loading-dot");
    expect(html).not.toContain("data-loading-bar");
  });

  it("분석 중 화면은 반복 스캔 그림 대신 마스코트를 쓴다", () => {
    const html = view(processing());

    expect(html).toContain("data-mascot-body");
    expect(html).not.toContain("scan-beam");
  });

  it("실패 화면에는 기다리는 움직임이 없다", () => {
    const html = view(failed("timeout"));

    expect(html).not.toContain("data-mascot-animated");
    expect(html).not.toContain("data-loading-dot");
  });
});

describe("공통 컴포넌트의 기본 모습", () => {
  it("ProgressSteps 는 live 없이 쓰면(진단 실행 화면) 막대·튀는 체크가 없다", () => {
    const html = renderToStaticMarkup(createElement(ProgressSteps, { steps: ["가", "나", "다"], done: 1 }));

    expect(html).not.toContain("data-loading-bar");
    expect(html).not.toContain("zoom-in");
  });

  it("Mascot 은 animated 없이 쓰면(헤더·사이드바) 움직이지 않는다", () => {
    expect(renderToStaticMarkup(createElement(Mascot))).not.toContain("data-mascot-animated");
    expect(renderToStaticMarkup(createElement(Mascot, { animated: true }))).toContain("data-mascot-animated");
  });
});

describe("실패 안내", () => {
  it("오류 코드 6종은 제목이 서로 다르고 모두 다시 올리기를 둔다", () => {
    expect(new Set(ERROR_CODES.map((code) => failureGuide(code).title)).size).toBe(6);
    for (const code of ERROR_CODES) {
      const html = view(failed(code));
      expect(html).toContain(failureGuide(code).title);
      expect(html).toContain(failureGuide(code).description);
      expect(html).toContain("다시 올리기");
    }
  });

  it.each([
    ["unreadable", "밝고 선명하게"],
    ["not_contract", "상가 임대차계약서"],
    ["masking_failed", "개인정보 보호를 위해 분석을 중단"],
    ["analysis_failed", "다시 올려"],
    ["service_unavailable", "잠시 후 다시 시도"],
    ["timeout", "다시 올려"],
  ] as const)("%s 안내는 API 명세의 방향을 따른다", (code, text) => {
    expect(view(failed(code))).toContain(text);
  });

  it("다시 찍는 방법은 글자를 못 읽은 경우에만 보여 준다", () => {
    for (const code of ERROR_CODES) {
      expect(view(failed(code)).includes("이렇게 다시 찍어 주세요")).toBe(code === "unreadable");
    }
  });

  it("코드가 없거나 모르는 값이면 공통 안내를 쓴다", () => {
    expect(failureGuide(null).title).toBe("분석에 실패했어요");
    expect(failureGuide("new_code" as ContractErrorCode)).toEqual(failureGuide(null));
  });

  it("원본을 지웠다는 말은 서버가 확인한 경우에만 한다", () => {
    expect(view(failed("timeout", true))).toContain("원본은 지웠어요");
    expect(view(failed("timeout", false))).toContain("아직 확인하지 못했어요");
    expect(originalNotice(false)).not.toContain("지웠어요");
  });
});

describe("조회 간격", () => {
  it.each([
    [0, 2_000],
    [29_999, 2_000],
    [30_000, 4_000],
    [59_999, 4_000],
    [60_000, 8_000],
    [179_999, 8_000],
    [180_000, 15_000],
  ])("%ims 뒤에는 %ims 간격이다", (elapsed, delay) => {
    expect(pollDelayMs(elapsed)).toBe(delay);
  });

  it("연속 실패하면 늘리고 429 는 15초 이상 기다린다", () => {
    expect(retryDelayMs(0, 1, apiError(503))).toBe(4_000);
    expect(retryDelayMs(0, 2, apiError(503))).toBe(8_000);
    expect(retryDelayMs(0, 1, apiError(429))).toBe(15_000);
  });

  it("연결 실패·제한 시간·429·5xx 만 다시 조회한다", () => {
    for (const error of [
      apiError(null),
      apiError(429),
      apiError(500),
      apiError(503),
      new DOMException("", "AbortError"),
    ]) {
      expect(isTransientError(error)).toBe(true);
    }
    for (const status of [401, 403, 404, 409, 422]) expect(isTransientError(apiError(status))).toBe(false);
  });
});

describe("조회 반복", () => {
  let poller: ContractPoller | null = null;

  beforeEach(() => vi.useFakeTimers({ now: 0 }));
  afterEach(() => {
    poller?.stop();
    poller = null;
    vi.useRealTimers();
  });

  /** 화면의 보임·숨김을 흉내 낸다 */
  function fakePage() {
    const listeners = new Set<() => void>();
    const page = {
      hidden: false,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    };
    const show = (visible: boolean) => {
      page.hidden = !visible;
      listeners.forEach((listener) => listener());
    };
    return { page: page as unknown as Document, show, listeners };
  }

  function start(load = vi.fn(async (_: AbortSignal) => processing()), page?: Document) {
    const onDetail = vi.fn();
    const onState = vi.fn<(state: PollState) => void>();
    const onFailure = vi.fn();
    poller = startContractPolling({ load, onDetail, onState, onFailure, page });
    return { load, onDetail, onState, onFailure, notice: () => onState.mock.lastCall?.[0].notice };
  }

  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it("2초마다 조회하고 오래 걸리면 간격을 늘린다", async () => {
    const times: number[] = [];
    start(
      vi.fn(async () => {
        times.push(Date.now() / 1000);
        return processing();
      }),
    );

    await wait(210_000);

    const gaps = times.map((time, index) => time - (times[index - 1] ?? 0));
    expect(times.slice(0, 3)).toEqual([2, 4, 6]);
    expect([...new Set(gaps)]).toEqual([2, 4, 8, 15]);
  });

  it("응답을 받기 전에는 다음 조회를 보내지 않는다", async () => {
    let finish: (detail: ContractDetail) => void = () => {};
    const { load } = start(
      vi.fn(
        () =>
          new Promise<ContractDetail>((resolve) => {
            finish = resolve;
          }),
      ),
    );

    await wait(10_000);
    poller?.checkNow();
    expect(load).toHaveBeenCalledTimes(1);

    finish(processing());
    await wait(2_000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it.each(["needs_review", "failed"] as const)("%s 가 되면 알리고 조회를 끝낸다", async (status) => {
    const { page, listeners } = fakePage();
    const { load, onDetail } = start(
      vi.fn(async () => processing({ status, step: null })),
      page,
    );

    await wait(60_000);

    expect(load).toHaveBeenCalledTimes(1);
    expect(onDetail).toHaveBeenCalledWith(expect.objectContaining({ status }));
    expect(listeners.size).toBe(0);
  });

  it("12분이 지나면 자동 조회를 멈추고, 다시 확인하면 이어서 조회한다", async () => {
    const { load, notice } = start();

    await wait(POLL_LIMIT_MS + 15_000);
    expect(notice()).toBe("too_long");
    const calls = load.mock.calls.length;
    await wait(60_000);
    expect(load).toHaveBeenCalledTimes(calls);

    poller?.checkNow();
    await wait(15_000);
    expect(load).toHaveBeenCalledTimes(calls + 2);
    expect(notice()).toBeNull();
  });

  it("3번 연속 실패하면 멈추고, 다시 확인해 성공하면 이어서 조회한다", async () => {
    let broken = true;
    const { load, notice, onDetail } = start(
      vi.fn(async () => {
        if (broken) throw apiError(503);
        return processing();
      }),
    );

    await wait(2_000);
    expect(notice()).toBe("retrying");
    await wait(60_000);
    expect(load).toHaveBeenCalledTimes(3);
    expect(notice()).toBe("unreachable");
    expect(onDetail).not.toHaveBeenCalled();

    broken = false;
    poller?.checkNow();
    // 1분이 지난 뒤라 다음 조회는 8초 간격이다
    await wait(8_000);
    expect(onDetail).toHaveBeenCalledTimes(2);
    expect(notice()).toBeNull();
  });

  it("중간에 성공하면 연속 실패를 다시 센다", async () => {
    let call = 0;
    const { notice } = start(
      vi.fn(async () => {
        call += 1;
        if (call % 3 !== 0) throw apiError(null);
        return processing();
      }),
    );

    await wait(120_000);

    expect(call).toBeGreaterThan(6);
    expect(notice()).not.toBe("unreachable");
  });

  it("다시 해도 안 되는 오류는 바로 끝낸다", async () => {
    const error = apiError(404);
    const { load, onFailure } = start(
      vi.fn(async (): Promise<ContractDetail> => {
        throw error;
      }),
    );

    await wait(60_000);

    expect(load).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledWith(error);
  });

  /** 취소될 때까지 응답하지 않는 조회 */
  const hanging = () =>
    vi.fn(
      (signal: AbortSignal) =>
        new Promise<ContractDetail>((_, reject) => {
          signal.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
        }),
    );

  it("응답이 없으면 제한 시간 뒤 끊고 다시 조회한다", async () => {
    const { load, notice } = start(hanging());

    await wait(2_000 + REQUEST_TIMEOUT_MS);
    expect(notice()).toBe("retrying");
    await wait(4_000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("화면이 숨으면 멈추고 돌아오면 바로 조회한다", async () => {
    const { page, show } = fakePage();
    const { load } = start(undefined, page);

    show(false);
    await wait(60_000);
    expect(load).not.toHaveBeenCalled();

    show(true);
    await wait(0);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("자동 조회를 멈춘 뒤에는 화면에 돌아와도 사용자를 기다린다", async () => {
    const { page, show } = fakePage();
    const { load } = start(
      vi.fn(async (): Promise<ContractDetail> => {
        throw apiError(503);
      }),
      page,
    );

    await wait(60_000);
    show(false);
    show(true);
    await wait(60_000);

    expect(load).toHaveBeenCalledTimes(3);
  });

  it("화면을 벗어나면 진행 중인 조회를 취소하고 결과를 버린다", async () => {
    const load = hanging();
    const { onState, onDetail, onFailure } = start(load);

    await wait(2_000);
    poller?.stop();
    await wait(60_000);

    expect(load.mock.calls[0]?.[0].aborted).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    for (const callback of [onState, onDetail, onFailure]) expect(callback).not.toHaveBeenCalled();
  });
});

describe("진행·실패 예시 응답", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
    resetSampleContracts();
  });
  afterEach(() => vi.useRealTimers());

  function get(id: string, authenticated = true): ContractDetail {
    const path = `/api/v1/contracts/${id}`;
    const handler = findMock("GET", path);
    if (!handler) throw new Error("A16 예시가 없다");
    return handler({
      method: "GET",
      path,
      query: new URLSearchParams(),
      body: null,
      authenticated,
    }) as ContractDetail;
  }
  /** 처음 조회한 때부터 단계 수만큼 지난 뒤의 상태 */
  const after = (id: string, steps: number) => {
    vi.setSystemTime(steps * SAMPLE_STEP_MS);
    return get(id);
  };

  it("네 단계를 거쳐 조건 확인으로 넘어간다", () => {
    const id = SAMPLE_PROGRESS_IDS.success;

    expect([0, 1, 2, 3].map((steps) => after(id, steps).step)).toEqual(["ocr", "masking", "analysis", "deletion"]);
    const done = after(id, 4);
    expect(done).toMatchObject({ id, status: "needs_review", step: null, original_deleted: true });
    expect(done.terms).toHaveLength(9);
  });

  it.each(ERROR_CODES)("%s 예시는 진행하다가 그 코드로 실패한다", (code) => {
    const id = SAMPLE_PROGRESS_IDS[code];

    expect(get(id).status).toBe("processing");
    expect(after(id, 4)).toMatchObject({ status: "failed", error_code: code, original_deleted: true });
  });

  it("처리 중과 실패에는 조건과 조항이 비어 있다", () => {
    for (const steps of [0, 4]) {
      expect(after(SAMPLE_PROGRESS_IDS.unreadable, steps)).toMatchObject({ terms: [], findings: [] });
    }
  });

  it("삭제를 확인하지 못한 실패와 끝나지 않는 계약이 있다", () => {
    get(SAMPLE_PROGRESS_IDS.notDeleted);
    expect(after(SAMPLE_PROGRESS_IDS.notDeleted, 4)).toMatchObject({ status: "failed", original_deleted: false });
    vi.setSystemTime(0);
    get(SAMPLE_PROGRESS_IDS.stuck);
    expect(after(SAMPLE_PROGRESS_IDS.stuck, 200)).toMatchObject({ status: "processing", step: "analysis" });
  });

  it("로그인하지 않으면 401 이다", () => {
    expect(() => get(SAMPLE_PROGRESS_IDS.success, false)).toThrow(expect.objectContaining({ status: 401 }));
  });

  it.each([
    ["shortOutage", false],
    ["longOutage", true],
  ] as const)("%s 예시는 조회가 실패했다가 회복한다", async (name, stops) => {
    const id = SAMPLE_PROGRESS_IDS[name];
    get(id);
    const notices: PollState["notice"][] = [];
    let latest = processing();
    const poller = startContractPolling({
      load: async () => get(id),
      onDetail: (detail) => {
        latest = detail;
      },
      onState: (state) => notices.push(state.notice),
      onFailure: vi.fn(),
    });

    await vi.advanceTimersByTimeAsync(30_000);
    expect(notices).toContain("retrying");
    expect(notices.includes("unreachable")).toBe(stops);
    if (stops) poller.checkNow();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(latest.status).toBe("needs_review");
    poller.stop();
  });
});
