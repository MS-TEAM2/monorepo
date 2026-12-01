import { describe, expect, it } from "vitest";

import type { DiagnosisCreateRequest } from "@/lib/api/diagnoses";
import { toDiagnosisCreateRequest } from "@/lib/diagnosis-costs";
import { reusableDiagnosisId, sameDiagnosisRequest } from "@/lib/diagnosis-edit";
import { EXAMPLE_FORM, INITIAL_FORM } from "@/lib/mock/startup/data";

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
