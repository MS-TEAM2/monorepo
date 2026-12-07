import { afterEach, describe, expect, it } from "vitest";

import { deleteDiagnosis, getDiagnosis } from "@/lib/api/diagnoses";
import { ApiError } from "@/lib/api/errors";
import { findMock } from "@/lib/api/mock";
import { DIAGNOSIS_DELETE_CONFIRM, diagnosisDeleteFailure } from "@/lib/diagnosis-delete";
import { resetDeletedSampleDiagnoses, SAMPLE_DIAGNOSIS_ID } from "@/lib/mock/diagnoses";
import "@/lib/mock";

afterEach(() => {
  resetDeletedSampleDiagnoses();
});

describe("기록에서 연 진단 결과의 삭제 (A12)", () => {
  it("예시 응답: 지우면 이후 조회는 404 다", () => {
    const path = `/api/v1/diagnoses/${SAMPLE_DIAGNOSIS_ID}`;
    const call = (method: "DELETE" | "GET") =>
      findMock(method, path)?.({ method, path, query: new URLSearchParams(), body: undefined, authenticated: true });
    expect(call("DELETE")).toBeNull();
    expect(() => call("GET")).toThrow(ApiError);
    expect(() => call("DELETE")).toThrow(ApiError);
  });

  it("404 는 이미 지워진 것으로, 403 은 다시 시도로 본다", () => {
    expect(diagnosisDeleteFailure(new ApiError("not_found", 404, null))).toEqual({ kind: "gone" });
    expect(diagnosisDeleteFailure(new ApiError("not_found", 403, null))).toEqual({ kind: "error", error: "server" });
    expect(diagnosisDeleteFailure(new ApiError("server", 503, null))).toEqual({ kind: "error", error: "server" });
  });

  it("확인 창은 되돌릴 수 없고 연결한 계약서는 연결만 풀린다고 알린다", () => {
    expect(DIAGNOSIS_DELETE_CONFIRM).toContain("되돌릴 수 없어요");
    expect(DIAGNOSIS_DELETE_CONFIRM).toContain("연결만 풀려요");
  });

  it("API 함수가 있다", () => {
    expect(typeof deleteDiagnosis).toBe("function");
    expect(typeof getDiagnosis).toBe("function");
  });
});
