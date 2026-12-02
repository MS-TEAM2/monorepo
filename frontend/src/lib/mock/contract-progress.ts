/**
 * 분석 진행·실패 화면을 확인하는 예시 계약 (SCRUM-146). 로그인한 뒤 /contract/review?id= 로 연다.
 * 처음 조회한 때부터 흐른 시간으로 상태가 바뀌고, 새로고침하면 처음부터 시작한다.
 */

import type { ContractDetail } from "@/lib/api/contracts";
import { ApiError } from "@/lib/api/errors";
import type { ContractErrorCode, ContractStep } from "@/lib/contract-progress";

/** 한 단계가 이어지는 시간 */
export const SAMPLE_STEP_MS = 5_000;

const STEPS: readonly ContractStep[] = ["ocr", "masking", "analysis", "deletion"];

const sampleId = (suffix: string) => `00000000-0000-4000-8000-000000000${suffix}`;

export const SAMPLE_PROGRESS_IDS = {
  success: sampleId("101"),
  unreadable: sampleId("111"),
  not_contract: sampleId("112"),
  masking_failed: sampleId("113"),
  analysis_failed: sampleId("114"),
  service_unavailable: sampleId("115"),
  timeout: sampleId("116"),
  notDeleted: sampleId("117"),
  /** 기록 목록(A32)에서 열면 바로 실패 상태다 (SCRUM-197) */
  alreadyFailed: sampleId("118"),
  stuck: sampleId("121"),
  shortOutage: sampleId("131"),
  longOutage: sampleId("132"),
} as const;

type Scenario = {
  /** 끝나기 전에 거치는 단계 수. null 이면 끝나지 않는다 */
  steps: number | null;
  /** 있으면 이 코드로 실패한다. 없으면 조건 확인으로 넘어간다 */
  error?: ContractErrorCode;
  originalDeleted?: boolean;
  /** 처음 조회한 때부터 이 구간(ms)에는 조회가 503 으로 실패한다 */
  outage?: readonly [number, number];
};

const SCENARIOS: Record<string, Scenario> = {
  [SAMPLE_PROGRESS_IDS.success]: { steps: 4 },
  [SAMPLE_PROGRESS_IDS.unreadable]: { steps: 1, error: "unreadable" },
  [SAMPLE_PROGRESS_IDS.not_contract]: { steps: 1, error: "not_contract" },
  [SAMPLE_PROGRESS_IDS.masking_failed]: { steps: 2, error: "masking_failed" },
  [SAMPLE_PROGRESS_IDS.analysis_failed]: { steps: 3, error: "analysis_failed" },
  [SAMPLE_PROGRESS_IDS.service_unavailable]: { steps: 1, error: "service_unavailable" },
  [SAMPLE_PROGRESS_IDS.timeout]: { steps: 1, error: "timeout" },
  [SAMPLE_PROGRESS_IDS.notDeleted]: { steps: 4, error: "service_unavailable", originalDeleted: false },
  [SAMPLE_PROGRESS_IDS.alreadyFailed]: { steps: 0, error: "unreadable" },
  [SAMPLE_PROGRESS_IDS.stuck]: { steps: null },
  [SAMPLE_PROGRESS_IDS.shortOutage]: { steps: 4, outage: [6_000, 10_000] },
  [SAMPLE_PROGRESS_IDS.longOutage]: { steps: 4, outage: [6_000, 30_000] },
};

const startedAt = new Map<string, number>();

/** 테스트에서 진행을 처음으로 되돌린다 */
export function resetSampleProgress(): void {
  startedAt.clear();
}

/** 진행·실패 예시의 지금 상태(A16). 예시 ID 가 아니면 null. `analyzed` 는 분석이 끝난 예시 계약이다 */
export function sampleProgressDetail(id: string, analyzed: ContractDetail): ContractDetail | null {
  const scenario = SCENARIOS[id];
  if (!scenario) return null;
  const start = startedAt.get(id) ?? Date.now();
  startedAt.set(id, start);
  const elapsed = Date.now() - start;
  if (scenario.outage && elapsed >= scenario.outage[0] && elapsed < scenario.outage[1]) {
    throw new ApiError("server", 503, "service_unavailable");
  }

  // 처리 중과 실패에는 terms, findings 가 빈 배열이고 법령 확인은 실행 전이라 law_check 가 null 이다 (A16)
  const unfinished: ContractDetail = {
    ...analyzed,
    id,
    terms: [],
    findings: [],
    law_check: null,
    original_deleted: false,
  };
  const index = Math.floor(elapsed / SAMPLE_STEP_MS);
  if (scenario.steps === null || index < scenario.steps) {
    // 끝나지 않는 예시는 조항 분석에 머문다
    const step = STEPS[scenario.steps === null ? Math.min(index, 2) : index] ?? "deletion";
    return { ...unfinished, status: "processing", step };
  }
  if (scenario.error) {
    return {
      ...unfinished,
      status: "failed",
      error_code: scenario.error,
      original_deleted: scenario.originalDeleted ?? true,
    };
  }
  return { ...analyzed, id };
}
