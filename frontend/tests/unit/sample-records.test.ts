import { afterEach, describe, expect, it, vi } from "vitest";

import { SAMPLE_CONTRACT_ID, SAMPLE_CONTRACT_LIST_IDS } from "@/lib/mock/contracts";
import { SAMPLE_DIAGNOSIS_ID, SAMPLE_DIAGNOSIS_LIST_IDS } from "@/lib/mock/diagnoses";
import { findMock } from "@/lib/api/mock";
import { isSampleRecord } from "@/lib/sample-records";
import "@/lib/mock";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("예시 데이터 표시는 미리 넣은 예시 기록에만 (SCRUM-353)", () => {
  it("예시 모드에서는 처음부터 들어 있는 예시 진단·계약에만 붙인다", () => {
    expect(isSampleRecord("diagnosis", SAMPLE_DIAGNOSIS_ID)).toBe(true);
    expect(isSampleRecord("contract", SAMPLE_CONTRACT_ID)).toBe(true);
  });

  it("직접 만든 기록(새 ID)과 다른 종류의 예시 ID 에는 붙이지 않는다", () => {
    expect(isSampleRecord("diagnosis", crypto.randomUUID())).toBe(false);
    expect(isSampleRecord("contract", crypto.randomUUID())).toBe(false);
    expect(isSampleRecord("contract", SAMPLE_DIAGNOSIS_ID)).toBe(false);
    expect(isSampleRecord("diagnosis", SAMPLE_CONTRACT_ID)).toBe(false);
  });

  it("실제 서버 모드에서는 어떤 기록에도 붙이지 않는다", () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "live");
    expect(isSampleRecord("diagnosis", SAMPLE_DIAGNOSIS_ID)).toBe(false);
    expect(isSampleRecord("contract", SAMPLE_CONTRACT_ID)).toBe(false);
  });

  it("진단만 실제 서버면 진단에는 붙이지 않고 계약 예시에는 붙인다", () => {
    vi.stubEnv("NEXT_PUBLIC_DIAGNOSIS_MODE", "live");
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
    expect(isSampleRecord("diagnosis", SAMPLE_DIAGNOSIS_ID)).toBe(false);
    expect(isSampleRecord("contract", SAMPLE_CONTRACT_ID)).toBe(true);
  });

  it.each([
    ["/api/v1/diagnoses", SAMPLE_DIAGNOSIS_LIST_IDS],
    ["/api/v1/contracts", SAMPLE_CONTRACT_LIST_IDS],
  ] as const)("%s: 예시 응답 목록의 처음 기록이 표시 대상 목록과 같다", (path, ids) => {
    const handler = findMock("GET", path);
    const list = handler?.({
      method: "GET",
      path,
      query: new URLSearchParams({ limit: "100" }),
      body: undefined,
      authenticated: true,
    }) as { items: { id: string }[] };
    expect(list.items.map((item) => item.id)).toEqual([...ids]);
  });
});
