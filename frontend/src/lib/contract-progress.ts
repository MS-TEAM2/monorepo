/**
 * S07·S08 분석 진행·실패 (SCRUM-146, Notion 계약서 기획 R8, API 명세서 A16).
 * 단계 표시, 오류 코드별 안내, 처리 중 계약의 조회 간격과 조회 반복을 정한다.
 */

import type { ContractDetail } from "@/lib/api/contracts";
import { ApiError } from "@/lib/api/errors";

export type ContractStep = NonNullable<ContractDetail["step"]>;
export type ContractErrorCode = NonNullable<ContractDetail["error_code"]>;

/** 업로드는 A15 접수로 끝났고, 뒤의 넷은 A16 `step` 순서다 */
export const ANALYSIS_STEP_LABELS = ["업로드 완료", "글자 인식", "개인정보 가리기", "조항 분석", "원본 삭제"] as const;

/**
 * 각 단계에서 지금 하는 일. ANALYSIS_STEP_LABELS 와 순서가 같다.
 * 개인정보·삭제 문구는 동의 문구(lib/contract-consent)와 스펙 R6·R7에 있는 사실만 쓴다. 걸리는 시간은 말하지 않는다.
 */
export const ANALYSIS_STEP_DETAILS = [
  "계약서를 받았어요.",
  "올린 계약서에서 글자를 읽고 있어요.",
  "이름·전화번호 같은 개인정보를 찾아 가리고 있어요. 외부 AI에는 가린 글만 보내요.",
  "가린 글에서 계약 조건을 뽑고, 조항을 관련 법령과 함께 살펴보고 있어요.",
  "분석을 마치고 서비스에 올린 원본을 지우고 있어요.",
] as const satisfies readonly string[] & { length: (typeof ANALYSIS_STEP_LABELS)["length"] };

const STEP_INDEX: Record<ContractStep, number> = { ocr: 1, masking: 2, analysis: 3, deletion: 4 };

/** 끝난 단계 수. 이 순번의 단계가 진행 중이다. `step` 이 비었으면 업로드만 끝난 것으로 본다 */
export function doneSteps(step: ContractStep | null): number {
  return step ? STEP_INDEX[step] : 1;
}

export type FailureGuide = {
  title: string;
  description: string;
  /** 다시 찍는 방법. 촬영으로 풀리는 실패에만 있다 */
  tips: readonly string[];
};

/** 문구는 초안이다. 안내 방향은 API 명세서 A16 의 오류 코드 표를 따른다 */
const FAILURE_GUIDES: Record<ContractErrorCode, FailureGuide> = {
  unreadable: {
    title: "계약서의 글자를 읽지 못했어요",
    description: "더 밝고 선명하게 촬영해서 다시 올려 주세요.",
    tips: [
      "밝은 곳에서 그림자와 빛 반사 없이 찍어요.",
      "한 장에 한 쪽씩, 네 모서리가 모두 나오게 찍어요.",
      "글자에 초점이 맞았고 흔들리지 않았는지 확인해요.",
    ],
  },
  not_contract: {
    title: "계약서를 확인해 주세요",
    description: "상가 임대차계약서가 맞는지 확인한 뒤 다시 올려 주세요.",
    tips: [],
  },
  masking_failed: {
    title: "개인정보 보호를 위해 분석을 중단했어요",
    description: "개인정보를 안전하게 가리지 못해 다음 단계로 넘어가지 않았어요. 계약서를 다시 올려 주세요.",
    tips: [],
  },
  analysis_failed: { title: "계약서를 분석하지 못했어요", description: "계약서를 다시 올려 주세요.", tips: [] },
  service_unavailable: {
    title: "지금은 분석을 마칠 수 없어요",
    description: "잠시 후 다시 시도해 주세요.",
    tips: [],
  },
  timeout: { title: "분석 시간이 너무 오래 걸렸어요", description: "계약서를 다시 올려 주세요.", tips: [] },
};

const UNKNOWN_FAILURE: FailureGuide = {
  title: "분석에 실패했어요",
  description: "계약서를 다시 올려 주세요.",
  tips: [],
};

export function failureGuide(code: ContractErrorCode | null): FailureGuide {
  // 화면보다 서버가 먼저 새 코드를 보낼 수 있어 표에 없으면 공통 안내를 쓴다
  return (code && FAILURE_GUIDES[code]) || UNKNOWN_FAILURE;
}

/** 원본을 지웠다는 말은 서버가 확인한 경우에만 한다 */
export function originalNotice(deleted: boolean): string {
  return deleted ? "서비스에 올린 원본은 지웠어요." : "서비스에 올린 원본이 삭제됐는지 아직 확인하지 못했어요.";
}

/** 이보다 오래 기다리면 오래 걸린다고 알린다 */
export const SLOW_AFTER_MS = 60_000;
/** 이보다 오래 처리 중이면 자동 조회를 멈춘다. API 명세의 서버 실패 처리 기준(10분 넘게 갱신 없음)보다 길게 둔다 */
export const POLL_LIMIT_MS = 12 * 60_000;
/** 조회 한 번의 제한 시간 */
export const REQUEST_TIMEOUT_MS = 15_000;
/** 이만큼 연속으로 실패하면 자동 조회를 멈춘다 */
export const MAX_POLL_ERRORS = 3;
const RATE_LIMIT_DELAY_MS = 15_000;

/** 다음 조회까지의 간격. 2초에서 시작해 오래 걸릴수록 늘린다 (A16) */
export function pollDelayMs(elapsedMs: number): number {
  if (elapsedMs < 30_000) return 2_000;
  if (elapsedMs < 60_000) return 4_000;
  if (elapsedMs < 180_000) return 8_000;
  return 15_000;
}

/** 조회에 실패한 뒤의 간격. 연속 실패할수록 늘리고, 요청이 많다(429)면 15초 이상 기다린다 */
export function retryDelayMs(elapsedMs: number, errors: number, error: unknown): number {
  const delay = Math.max(pollDelayMs(elapsedMs), 2_000 * 2 ** errors);
  return error instanceof ApiError && error.status === 429 ? Math.max(delay, RATE_LIMIT_DELAY_MS) : delay;
}

/** 다시 조회하면 풀릴 수 있는 실패인지. 연결 실패·제한 시간·429·5xx 다 */
export function isTransientError(error: unknown): boolean {
  return !(error instanceof ApiError) || error.kind === "network" || error.kind === "server";
}

export type PollNotice =
  /** 조회에 실패해 자동으로 다시 조회한다 */
  | "retrying"
  /** 연속으로 실패해 자동 조회를 멈췄다 */
  | "unreachable"
  /** 너무 오래 처리 중이라 자동 조회를 멈췄다 */
  | "too_long";

export type PollState = { slow: boolean; notice: PollNotice | null };

export const IDLE_POLL: PollState = { slow: false, notice: null };

type PageVisibility = Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;

export type ContractPoller = {
  /** 사용자가 누른 `다시 확인`. 바로 조회하고 자동 조회를 다시 시작한다 */
  checkNow: () => void;
  /** 계약을 삭제하는 동안 조회를 멈춘다. 보낸 조회는 취소하고 그 결과는 버린다 */
  pause: () => void;
  /** `pause` 를 푼다. 자동 조회를 멈춘 상태가 아니면 바로 한 번 조회한다 */
  resume: () => void;
  stop: () => void;
};

/**
 * 처리 중인 계약을 끝날 때까지 다시 조회한다. 응답을 받은 뒤에 다음 조회를 예약해 요청이 겹치지 않는다.
 * 화면이 숨으면 예약하지 않고, 돌아오면 바로 조회한다.
 */
export function startContractPolling({
  load,
  onDetail,
  onState,
  onFailure,
  page,
}: {
  load: (signal: AbortSignal) => Promise<ContractDetail>;
  onDetail: (detail: ContractDetail) => void;
  onState: (state: PollState) => void;
  /** 다시 조회해도 풀리지 않는 실패. 조회를 끝낸다 */
  onFailure: (error: unknown) => void;
  page?: PageVisibility;
}): ContractPoller {
  const startedAt = Date.now();
  let limitAt = startedAt + POLL_LIMIT_MS;
  let errors = 0;
  let stopped = false;
  /** 자동 조회를 멈추고 사용자를 기다린다 */
  let waiting = false;
  let paused = false;
  let request: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const publish = (notice: PollNotice | null) => {
    waiting = notice === "unreachable" || notice === "too_long";
    onState({ slow: Date.now() - startedAt >= SLOW_AFTER_MS, notice });
  };

  const schedule = (delay: number) => {
    clearTimeout(timer);
    if (!paused && !page?.hidden) timer = setTimeout(poll, delay);
  };

  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    request?.abort();
    page?.removeEventListener("visibilitychange", onVisibility);
  };

  async function poll() {
    clearTimeout(timer);
    if (stopped || paused || request) return;
    const controller = new AbortController();
    request = controller;
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let result: { detail: ContractDetail } | { error: unknown };
    try {
      result = { detail: await load(controller.signal) };
    } catch (error) {
      result = { error };
    }
    clearTimeout(timeout);
    // 일시 정지로 취소한 조회의 결과는 쓰지 않는다
    if (request !== controller) return;
    request = null;
    if (stopped) return;

    const elapsed = Date.now() - startedAt;
    const expired = Date.now() >= limitAt;
    if ("detail" in result) {
      errors = 0;
      const processing = result.detail.status === "processing";
      if (!processing) stop();
      onDetail(result.detail);
      if (!processing) return;
      publish(expired ? "too_long" : null);
      if (!expired) schedule(pollDelayMs(elapsed));
      return;
    }
    if (!isTransientError(result.error)) {
      stop();
      onFailure(result.error);
      return;
    }
    errors += 1;
    if (errors >= MAX_POLL_ERRORS) {
      publish("unreachable");
    } else if (expired) {
      publish("too_long");
    } else {
      publish("retrying");
      schedule(retryDelayMs(elapsed, errors, result.error));
    }
  }

  function onVisibility() {
    if (page?.hidden) clearTimeout(timer);
    else if (!waiting) void poll();
  }

  page?.addEventListener("visibilitychange", onVisibility);
  schedule(pollDelayMs(0));

  return {
    checkNow: () => {
      if (stopped || paused || request) return;
      errors = 0;
      limitAt = Date.now() + POLL_LIMIT_MS;
      publish(null);
      void poll();
    },
    pause: () => {
      paused = true;
      clearTimeout(timer);
      const current = request;
      request = null;
      current?.abort();
    },
    resume: () => {
      if (stopped || !paused) return;
      paused = false;
      if (!waiting && !page?.hidden) void poll();
    },
    stop,
  };
}
