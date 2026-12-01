import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createDiagnosis, type DiagnosisCreateRequest } from "@/lib/api/diagnoses";
import { toDiagnosisCreateRequest, toDiagnosisFormState } from "@/lib/diagnosis-costs";
import { loadLatestDiagnosis, reusableDiagnosisId, sameDiagnosisRequest } from "@/lib/diagnosis-edit";
import { SAMPLE_DIAGNOSIS_ID } from "@/lib/mock/diagnoses";
import { EXAMPLE_FORM, INITIAL_FORM } from "@/lib/mock/startup/data";
import { saveSession, type SessionStorageLike } from "@/lib/session";

const location = { address: "서울 마포구 양화로 160", lat: 37.5565, lng: 126.9236 };
const form = { ...INITIAL_FORM, ...EXAMPLE_FORM, areaM2: "33", rentMan: "250" };
const base: DiagnosisCreateRequest = toDiagnosisCreateRequest({ location, categoryId: "cafe", form });

describe("같은 진단 요청인지 (SCRUM-247 중복 저장 막기)", () => {
  it("값이 모두 같으면 같다. 키 순서는 상관없다", () => {
    const reordered = Object.fromEntries(Object.entries(base).reverse()) as DiagnosisCreateRequest;
    expect(sameDiagnosisRequest(base, toDiagnosisCreateRequest({ location, categoryId: "cafe", form }))).toBe(true);
    expect(sameDiagnosisRequest(base, reordered)).toBe(true);
  });

  it("면적·월세·위치·업종 중 하나만 바뀌어도 다르다", () => {
    const changed = [
      toDiagnosisCreateRequest({ location, categoryId: "cafe", form: { ...form, areaM2: "34" } }),
      toDiagnosisCreateRequest({ location, categoryId: "cafe", form: { ...form, rentMan: "260" } }),
      toDiagnosisCreateRequest({ location: { ...location, lat: 37.5 }, categoryId: "cafe", form }),
      toDiagnosisCreateRequest({ location, categoryId: "korean", form }),
    ];
    for (const request of changed) expect(sameDiagnosisRequest(base, request)).toBe(false);
  });

  it("저장된 진단과 같을 때만 그 진단 ID 를 다시 쓴다", () => {
    expect(reusableDiagnosisId({ id: "d1", request: base }, base)).toBe("d1");
    expect(reusableDiagnosisId({ id: "d1", request: base }, { ...base, area_sqm: 40 })).toBeNull();
    expect(reusableDiagnosisId(null, base)).toBeNull();
  });
});

describe("최신 진단 불러오기 (A10 → A11 예시 응답)", () => {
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

  it("가장 최근에 진단한 값을 불러오고, 불러온 값으로 만든 요청은 그 진단과 같다", async () => {
    await createDiagnosis(
      toDiagnosisCreateRequest({ location, categoryId: "cafe", form: { ...form, rentMan: "300" } }),
    );
    const created = await createDiagnosis(base);
    const latest = await loadLatestDiagnosis();
    expect(latest.id).toBe(created.id);
    expect(latest.id).not.toBe(SAMPLE_DIAGNOSIS_ID);
    const restored = toDiagnosisFormState(latest);
    expect(restored.areaM2).toBe("33");
    expect(restored.rentMan).toBe("250");
  });
});
