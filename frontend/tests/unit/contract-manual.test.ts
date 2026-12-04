import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";

import { ManualContractNotice } from "@/components/screens/contract-findings";
import { ContractTermsForm } from "@/components/screens/contract-terms-form";
import type { ContractDetail } from "@/lib/api/contracts";
import { ApiError, errorKindFromStatus } from "@/lib/api/errors";
import { findMock } from "@/lib/api/mock";
import { buildManualRequest, manualFailure } from "@/lib/contract-manual";
import { emptyContractFields } from "@/lib/contract-terms";
import { resetSampleContracts } from "@/lib/mock/contracts";
import { SAMPLE_DIAGNOSIS_ID } from "@/lib/mock/diagnoses";
import type { ContractField } from "@/lib/mock/startup/types";

const apiError = (status: number, code: string | null = null) =>
  new ApiError(errorKindFromStatus(status), status, code);

/** 사용자가 칸을 채운 것처럼 만든다. 값이 있는 칸은 저장할 때 확인한 것으로 본다 */
function filled(values: Record<string, string>): ContractField[] {
  return emptyContractFields().map((field) =>
    field.key in values ? { ...field, input: values[field.key] ?? "", ok: true } : field,
  );
}
const REQUIRED = { rent: "270", start: "2026-12-01", end: "2028-11-30" };

describe("직접 입력 칸", () => {
  it("값이 모두 비어 있고 신뢰도·원문 근거가 없다", () => {
    const fields = emptyContractFields();
    expect(fields).toHaveLength(9);
    for (const field of fields) {
      expect(field.input).toBe("");
      expect(field.src).toBe("");
      expect(field.conf).toBe(0);
      // 신뢰도 정보 없음으로 둬서 낮은 신뢰도 칸처럼 강조하지 않는다
      expect(field.confUnknown).toBe(true);
      expect(field.needsInput).toBeFalsy();
    }
  });

  it("폼이 manual 이면 신뢰도·원문 근거 문구를 그리지 않는다", () => {
    const render = (manual: boolean) =>
      renderToStaticMarkup(
        createElement(ContractTermsForm, {
          manual,
          fields: emptyContractFields(),
          onChange: () => {},
          error: null,
          submitLabel: "저장",
          onSubmit: () => {},
          backLabel: "이전",
          onBack: () => {},
        }),
      );
    const manual = render(true);
    expect(manual).not.toContain("신뢰도");
    expect(manual).not.toContain("원문 근거");
    expect(manual).not.toContain("원문 보고 입력");
    expect(manual).toContain("월세 (차임)");
    // 읽어 온 값(업로드 계약)에는 그대로 보인다
    const upload = render(false);
    expect(upload).toContain("원문 근거 없음");
  });
});

describe("A41 본문", () => {
  it("terms 9개와 진단 ID 를 만든다. 입력하지 않은 칸은 null 이다", () => {
    const { body, error } = buildManualRequest(filled(REQUIRED), SAMPLE_DIAGNOSIS_ID);
    expect(error).toBeNull();
    expect(body?.diagnosis_id).toBe(SAMPLE_DIAGNOSIS_ID);
    expect(body?.terms).toHaveLength(9);
    expect(body?.terms.find((term) => term.term_key === "monthly_rent")?.confirmed_value).toBe(2_700_000);
    expect(body?.terms.find((term) => term.term_key === "start_date")?.confirmed_value).toBe("2026-12-01");
    expect(body?.terms.find((term) => term.term_key === "deposit")?.confirmed_value).toBeNull();
    // A17 의 complete 는 A41 본문에 없다
    expect(body).not.toHaveProperty("complete");
  });

  it("진단을 연결하지 않으면 diagnosis_id 를 보내지 않는다", () => {
    const { body } = buildManualRequest(filled(REQUIRED), null);
    expect(body).not.toBeNull();
    expect(body).not.toHaveProperty("diagnosis_id");
  });

  it("월세·시작일·종료일이 비면 보내지 않고 고칠 칸을 알려 준다", () => {
    for (const [missing, field] of [
      ["rent", "rent"],
      ["start", "start"],
      ["end", "end"],
    ] as const) {
      const values: Record<string, string> = { ...REQUIRED };
      delete values[missing];
      const result = buildManualRequest(filled(values), null);
      expect(result.body).toBeNull();
      expect(result.field).toBe(field);
    }
  });

  it("종료일이 시작일보다 앞서거나 같으면 보내지 않는다", () => {
    for (const end of ["2026-12-01", "2026-11-30"]) {
      const result = buildManualRequest(filled({ ...REQUIRED, end }), null);
      expect(result.body).toBeNull();
      expect(result.field).toBe("end");
    }
  });
});

describe("저장 실패 문구", () => {
  it("terms_incomplete·invalid_term 은 고칠 칸을 안내한다", () => {
    expect(manualFailure(apiError(422, "terms_incomplete"), { linked: false })).toMatchObject({
      kind: "message",
      title: "꼭 확인할 조건이 빠졌어요",
    });
    expect(manualFailure(apiError(422, "invalid_term"), { linked: false })).toMatchObject({
      kind: "message",
      title: "형식이 맞지 않는 값이 있어요",
    });
  });

  it("진단을 연결해 보냈을 때만 404 를 진단 없음으로 본다", () => {
    expect(manualFailure(apiError(404, "not_found"), { linked: true }).kind).toBe("diagnosis_not_found");
    expect(manualFailure(apiError(404, "not_found"), { linked: false }).kind).toBe("message");
  });

  it("로그인 만료·요청 많음·서버 준비 전·네트워크 오류를 구분한다", () => {
    expect(manualFailure(apiError(401, "unauthorized"), { linked: false }).title).toBe("로그인이 필요해요");
    expect(manualFailure(apiError(429, "rate_limited"), { linked: false }).title).toBe("요청이 많아요");
    expect(manualFailure(apiError(503, "service_unavailable"), { linked: false }).title).toBe(
      "지금은 저장할 수 없어요",
    );
    expect(manualFailure(new TypeError("Failed to fetch"), { linked: false }).title).toBe(
      "인터넷 연결을 확인해 주세요",
    );
  });
});

describe("source: manual 화면", () => {
  it("특약을 분석하지 않았다고 알린다. 위험 특약이 없다고 쓰지 않는다", () => {
    const html = renderToStaticMarkup(createElement(ManualContractNotice));
    expect(html).toContain("특약은 분석하지 않았어요");
    expect(html).toContain("위험 특약이 없다는 뜻이 아니니");
    expect(html).not.toContain("자동 검토에서 찾은 항목이 없어요");
  });
});

describe("A41 예시 응답", () => {
  beforeEach(() => resetSampleContracts());

  function post(body: unknown, authenticated = true): ContractDetail {
    const handler = findMock("POST", "/api/v1/contracts/manual");
    if (!handler) throw new Error("A41 예시가 없다");
    return handler({
      method: "POST",
      path: "/api/v1/contracts/manual",
      query: new URLSearchParams(),
      body,
      authenticated,
    }) as ContractDetail;
  }
  const body = (diagnosis_id?: string) => {
    const built = buildManualRequest(filled(REQUIRED), diagnosis_id ?? null);
    if (!built.body) throw new Error(built.error);
    return built.body;
  };

  it("확인을 마친 manual 계약을 만들고 A16 으로 다시 불러온다", () => {
    const created = post(body(SAMPLE_DIAGNOSIS_ID));
    expect(created).toMatchObject({
      status: "confirmed",
      source: "manual",
      step: null,
      findings: [],
      law_check: null,
      judgments: null,
      application: null,
      diagnosis_id: SAMPLE_DIAGNOSIS_ID,
    });
    expect(created.terms).toHaveLength(9);
    expect(created.terms.find((term) => term.term_key === "monthly_rent")?.confirmed_value).toBe(2_700_000);
    const read = findMock("GET", `/api/v1/contracts/${created.id}`);
    expect(
      read?.({
        method: "GET",
        path: `/api/v1/contracts/${created.id}`,
        query: new URLSearchParams(),
        body: null,
        authenticated: true,
      }),
    ).toEqual(created);
  });

  it("로그인하지 않으면 401 이다", () => {
    expect(() => post(body(), false)).toThrow(ApiError);
  });

  it("필수 조건이 없으면 terms_incomplete, 같은 키를 두 번 보내면 invalid_term 이다", () => {
    expect(() => post({ terms: [{ term_key: "monthly_rent", confirmed_value: 2_700_000 }] })).toThrowError(
      expect.objectContaining({ status: 422, code: "terms_incomplete" }),
    );
    const duplicated = {
      terms: [
        ...body().terms,
        { term_key: "deposit", confirmed_value: 1 },
        { term_key: "deposit", confirmed_value: 2 },
      ],
    };
    expect(() => post(duplicated)).toThrowError(expect.objectContaining({ status: 422, code: "invalid_term" }));
  });
});
