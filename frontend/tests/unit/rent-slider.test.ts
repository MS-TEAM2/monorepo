import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createSimulation } from "@/lib/api/diagnoses";
import { SAMPLE_DIAGNOSIS_ID } from "@/lib/mock/diagnoses";
import {
  breakEvenRentButtonMan,
  rentSliderMax,
  shouldSimulateRent,
  sliderAffordableMan,
  toRentSimulationRequest,
} from "@/lib/rent-slider";
import { saveSession, type SessionStorageLike } from "@/lib/session";

describe("월세 슬라이더 서버 계산(A13) 규칙", () => {
  it("만원을 원 정수로 바꿔 월세만 덮어쓴다", () => {
    expect(toRentSimulationRequest(220)).toEqual({ overrides: { monthly_rent: 2_200_000 } });
    expect(toRentSimulationRequest(212.5)).toEqual({ overrides: { monthly_rent: 2_125_000 } });
  });

  it("놓은 월세가 마지막으로 보낸 값과 다를 때만 부른다", () => {
    expect(shouldSimulateRent({ diagnosisId: "d1", rentMan: 220, lastSentRentMan: null })).toBe(true);
    expect(shouldSimulateRent({ diagnosisId: "d1", rentMan: 220, lastSentRentMan: 250 })).toBe(true);
    expect(shouldSimulateRent({ diagnosisId: "d1", rentMan: 220, lastSentRentMan: 220 })).toBe(false);
  });

  it("진단 ID가 없거나 월세가 0원이면 부르지 않는다", () => {
    expect(shouldSimulateRent({ diagnosisId: null, rentMan: 220, lastSentRentMan: null })).toBe(false);
    expect(shouldSimulateRent({ diagnosisId: "d1", rentMan: 0, lastSentRentMan: null })).toBe(false);
    expect(shouldSimulateRent({ diagnosisId: "d1", rentMan: Number.NaN, lastSentRentMan: null })).toBe(false);
  });
});

describe("슬라이더 한도는 입력한 부가세 기준에 맞춘다", () => {
  it("부가세 별도로 입력했으면 손익분기 월세(공급가) 그대로다", () => {
    expect(sliderAffordableMan(5_400_000, true)).toBe(540);
  });

  it("부가세 포함으로 입력했으면 1.1배(부가세 포함 금액)로 바꾼다", () => {
    expect(sliderAffordableMan(5_400_000, false)).toBe(594);
  });

  it("값이 없으면 null, 음수는 그대로 둔다", () => {
    expect(sliderAffordableMan(null, false)).toBeNull();
    expect(sliderAffordableMan(-900_000, true)).toBe(-90);
  });
});

describe("A13 예시 응답", () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    const storage: SessionStorageLike = {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => void data.set(key, value),
      removeItem: (key) => void data.delete(key),
    };
    vi.stubGlobal("window", { localStorage: storage, sessionStorage: storage, dispatchEvent: () => true });
    saveSession({ token: "tok", expires_at: new Date(Date.now() + 60_000).toISOString() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("월세 220만이면 공통 시험 사례(A13 예시)와 같은 값을 준다", async () => {
    const result = await createSimulation(SAMPLE_DIAGNOSIS_ID, toRentSimulationRequest(220));
    expect(result).toMatchObject({
      source: "user",
      break_even_sales: 11_166_667,
      monthly_profit: 1_100_000,
      affordable_rent: 3_300_000,
      estimated_loss: null,
    });
  });
});

describe("슬라이더 최대값은 손익분기 월세도 담는다", () => {
  it("손익분기 월세가 범위 안이면 지금과 같다 (1000만원 또는 입력 월세의 2배)", () => {
    expect(rentSliderMax(300, 500)).toBe(1000);
    expect(rentSliderMax(800, 700)).toBe(1600);
    expect(rentSliderMax(530, null)).toBe(1100);
  });

  it("손익분기 월세가 크면 1.2배까지 늘려 손익분기 표시가 슬라이더 안에 보인다", () => {
    expect(rentSliderMax(400, 1500)).toBe(1800);
    expect(rentSliderMax(400, 1234)).toBe(1500);
  });

  it("손익분기 월세가 없거나 0 이하면 반영하지 않는다", () => {
    expect(rentSliderMax(300, null)).toBe(1000);
    expect(rentSliderMax(300, -200)).toBe(1000);
    expect(rentSliderMax(300, 0)).toBe(1000);
  });
});

describe("손익분기 월세로 맞추기는 10만원 단위로 내린다", () => {
  it("부가세 포함으로 바꾼 값이 1,155만원이면 1,160만원이 아니라 1,150만원이다 (적자가 나지 않게)", () => {
    expect(breakEvenRentButtonMan(10_500_000, false)).toBe(1150);
  });

  it("부가세 별도면 공급가 그대로 내린다", () => {
    expect(breakEvenRentButtonMan(10_500_000, true)).toBe(1050);
    expect(breakEvenRentButtonMan(10_499_000, true)).toBe(1040);
  });

  it("값이 없으면 null, 음수면 0", () => {
    expect(breakEvenRentButtonMan(null, true)).toBeNull();
    expect(breakEvenRentButtonMan(-2_000_000, true)).toBe(0);
  });
});
