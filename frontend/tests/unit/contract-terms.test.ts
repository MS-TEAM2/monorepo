import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ContractPreview } from "@/components/screens/contract-preview";
import { ContractLoadView } from "@/components/screens/contract-server-review";
import { ContractTermsForm } from "@/components/screens/contract-terms-form";
import { getContract, updateContractTerms } from "@/lib/api/contracts";
import { ApiError, errorKindFromStatus } from "@/lib/api/errors";
import { loadFailure, saveFailure, type LoadFailure } from "@/lib/contract-failure";
import { findMock } from "@/lib/api/mock";
import { exampleContractLines, previewKind } from "@/lib/contract-preview";
import {
  appliedFromFields,
  buildTermsRequest,
  confirmAllCards,
  confirmationProgress,
  contractPeriod,
  dateFromInput,
  detailSummary,
  diagnosisHeadline,
  endDateAfter,
  fieldsFromTerms,
  formatDateInput,
  formatPeriod,
  inputFromDate,
  penaltyOverlap,
  penaltySummary,
  periodProblem,
  termCards,
  termsToSave,
  upgradeContractFields,
  type ContractTerm,
  type TermKey,
} from "@/lib/contract-terms";
import { resetSampleContracts, SAMPLE_CONTRACT_ID, sampleContractDetail } from "@/lib/mock/contracts";
import { createContractFields } from "@/lib/mock/startup/data";
import type { ContractField } from "@/lib/mock/startup/types";

const term = (term_key: TermKey, patch: Partial<ContractTerm> = {}): ContractTerm => ({
  term_key,
  extracted_value: null,
  confirmed_value: null,
  evidence_text: null,
  page_no: null,
  confidence: null,
  ...patch,
});

const byKey = (fields: readonly ContractField[], key: string) => {
  const field = fields.find((item) => item.key === key);
  if (!field) throw new Error(`${key} 칸이 없다`);
  return field;
};

/** 예시 칸에서 필요한 칸만 확인하고 값을 바꾼다 */
function confirmed(patches: Record<string, Partial<ContractField>> = {}): ContractField[] {
  const required: Record<string, Partial<ContractField>> = { rent: {}, start: {}, end: {} };
  const all = { ...required, ...patches };
  return createContractFields().map((field) => (all[field.key] ? { ...field, ok: true, ...all[field.key] } : field));
}

/** 태그 사이 주석을 지워 화면 글자를 이어서 찾는다 */
const renderForm = (fields: ContractField[]) =>
  renderToStaticMarkup(
    createElement(ContractTermsForm, {
      fields,
      onChange: vi.fn(),
      error: "",
      submitLabel: "확인한 조건 반영하기",
      onSubmit: vi.fn(),
      backLabel: "이전",
      onBack: vi.fn(),
    }),
  ).replaceAll("<!-- -->", "");

/** 화면의 선택 칩(라디오)을 `글자:고름` 으로, 화면 순서대로 */
const choices = (html: string) =>
  [...html.matchAll(/<input type="radio"([^>]*)\/>([^<]+)<\/label>/g)].map(
    ([, attrs, label]) => `${label}:${attrs.includes('checked=""')}`,
  );

const sent = (fields: ContractField[], key: TermKey) =>
  buildTermsRequest(fields).body?.terms.find((item) => item.term_key === key)?.confirmed_value;

describe("A16 조건을 입력 칸으로", () => {
  it("원·비율·boolean 을 만원·%·글자로 바꾸고 근거와 쪽을 남긴다", () => {
    const fields = fieldsFromTerms([
      term("monthly_rent", {
        extracted_value: 3_000_000,
        evidence_text: "차임 월 금 삼백만원",
        page_no: 2,
        confidence: 0.95,
      }),
      term("rent_vat_included", { extracted_value: false }),
      term("annual_increase_rate", { extracted_value: 0.07 }),
      term("start_date", { extracted_value: "2027-01-01" }),
      term("early_termination", {
        extracted_value: {
          allowed: true,
          penalty_amount: 5_000_000,
          notice_months: 3,
          penalty_covers_remaining_rent: null,
        },
      }),
      term("restoration", { extracted_value: { scope: "공실 상태", estimated_cost: null } }),
    ]);

    expect(fields).toHaveLength(9);
    expect(byKey(fields, "rent")).toMatchObject({
      input: "300",
      unit: "만원",
      src: "차임 월 금 삼백만원",
      page: 2,
      conf: 0.95,
      ok: false,
    });
    expect(byKey(fields, "vat").input).toBe("별도");
    expect(byKey(fields, "raise").input).toBe("7");
    expect(byKey(fields, "start").input).toBe("2027-01-01");
    expect(byKey(fields, "penalty")).toMatchObject({
      input: "500",
      detail: { allowed: "yes", noticeMonths: "3", coversRent: "" },
    });
    expect(byKey(fields, "restore")).toMatchObject({ input: "", detail: { scope: "공실 상태" } });
  });

  it("추출값이 null 이면 빈칸으로 둔다", () => {
    const fields = fieldsFromTerms([term("management_fee", { evidence_text: "관리비 3?만원", confidence: 0.58 })]);

    expect(byKey(fields, "mgmt")).toMatchObject({ input: "", ok: false, conf: 0.58, confUnknown: false });
    expect(byKey(fields, "deposit")).toMatchObject({ input: "", confUnknown: true, src: "" });
  });

  it("신뢰도가 높아도 값이 비어 오면 직접 입력 칸으로 표시한다", () => {
    const fields = fieldsFromTerms([term("annual_increase_rate", { confidence: 0.9 })]);

    expect(byKey(fields, "raise")).toMatchObject({ input: "", needsInput: true });
    expect(renderForm(fields)).toContain("신뢰도 90% · 직접 입력");
  });

  it("확인값이 있으면 추출값보다 앞서고 확인한 칸으로 연다", () => {
    const fields = fieldsFromTerms([term("monthly_rent", { extracted_value: 3_000_000, confirmed_value: 2_700_000 })]);

    expect(byKey(fields, "rent")).toMatchObject({ input: "270", ok: true });
  });

  it("만원으로 떨어지지 않는 금액은 원 단위 칸으로 두고 그대로 돌려보낸다", () => {
    const rent = byKey(fieldsFromTerms([term("monthly_rent", { extracted_value: 2_235_500 })]), "rent");

    expect(rent).toMatchObject({ input: "2235500", unit: "원" });
    expect(sent(confirmed({ rent: { ...rent, ok: true } }), "monthly_rent")).toBe(2_235_500);
  });
});

describe("A17 요청 만들기", () => {
  it("확인한 칸은 API 단위로, 나머지는 null 로 아홉 조건을 모두 보낸다", () => {
    const fields = confirmed({ vat: {}, raise: {}, penalty: {}, deposit: { ok: false } });
    const { body, error } = buildTermsRequest(fields);

    expect(error).toBeNull();
    expect(body?.complete).toBe(true);
    expect(Object.fromEntries(body?.terms.map((item) => [item.term_key, item.confirmed_value]) ?? [])).toEqual({
      deposit: null,
      monthly_rent: 3_000_000,
      management_fee: null,
      rent_vat_included: false,
      start_date: "2027-01-01",
      end_date: "2028-12-31",
      annual_increase_rate: 0.07,
      early_termination: {
        allowed: true,
        penalty_amount: null,
        notice_months: null,
        penalty_covers_remaining_rent: true,
      },
      restoration: null,
    });
  });

  it.each(["rent", "start", "end"])("%s 을 확인하지 않으면 보내지 않는다", (key) => {
    expect(buildTermsRequest(confirmed({ [key]: { ok: false } })).error).toContain("계약 기간(시작일·종료일)");
  });

  it.each(["rent", "start", "end"])("%s 을 확인하지 않으면 그 칸을 고칠 곳으로 알려 준다", (key) => {
    expect(buildTermsRequest(confirmed({ [key]: { ok: false } })).field).toBe(key);
  });

  it("종료일이 시작일보다 앞서면 종료일 칸을 알려 주고, 통과하면 칸이 없다", () => {
    expect(buildTermsRequest(confirmed({ start: { input: "2027-01-01" }, end: { input: "2026-01-01" } })).field).toBe(
      "end",
    );
    expect(buildTermsRequest(confirmed({})).field).toBeNull();
  });

  it("확인 체크만 하고 비운 필수 칸도 막는다", () => {
    expect(buildTermsRequest(confirmed({ rent: { input: " " } })).error).not.toBeNull();
  });

  it.each([
    ["rent", { input: "0" }, "1원 이상"],
    ["rent", { input: "1000001" }, "100억"],
    ["deposit", { input: "." }, "100억"],
    ["raise", { input: "101" }, "0–100%"],
    ["start", { input: "2027-02-30" }, "날짜"],
    ["end", { input: "2027-01-01" }, "시작일보다 뒤"],
    ["vat", { input: "모름" }, "포함인지 별도인지"],
    ["penalty", { detail: { noticeMonths: "121" } }, "통보 기간"],
    ["restore", { detail: { scope: "가".repeat(501) } }, "500자"],
  ])("서버가 거절할 %s 값은 사유를 알린다", (key, patch, message) => {
    const result = buildTermsRequest(confirmed({ [key]: patch }));

    expect(result.body).toBeNull();
    expect(result.error).toContain(message);
  });

  it("원상복구는 범위만 확인해도 보낸다", () => {
    expect(sent(confirmed({ restore: { detail: { scope: "공실 상태" } } }), "restoration")).toEqual({
      scope: "공실 상태",
      estimated_cost: null,
    });
  });
});

describe("저장 전 검사 (SCRUM-312, 체크 없이 저장)", () => {
  const withInput = (key: string, input: string) =>
    createContractFields().map((field) => (field.key === key ? { ...field, input } : field));

  it("체크하지 않아도 값이 있는 항목은 모두 확인값으로, 빈 항목은 null 로 보낸다", () => {
    const fields = createContractFields().map((field) => ({ ...field, ok: false }));
    const result = termsToSave(fields);

    expect(result.error).toBeNull();
    const body = buildTermsRequest(result.confirmed!).body!;
    const progress = confirmationProgress(result.confirmed!);
    expect(body.terms.filter((term) => term.confirmed_value !== null)).toHaveLength(
      // 계약 기간 카드는 A17 의 start_date·end_date 두 항목이다
      progress.total + 1,
    );
    expect(body.terms.filter((term) => term.confirmed_value === null).length).toBeGreaterThan(0);
  });

  it.each([
    ["rent", "rent"],
    ["start", "start"],
    // 시작일·종료일은 계약 기간 카드 하나라 둘 중 하나가 비면 그 카드(첫 칸 start)로 데려간다
    ["end", "start"],
  ])("필수 칸 %s 가 비면 저장하지 않고 그 칸이 든 카드(%s)를 알려 준다", (key, card) => {
    const result = termsToSave(withInput(key, ""));

    expect(result.confirmed).toBeNull();
    expect(result.field).toBe(card);
    expect(result.error).toBe("월세와 계약 기간(시작일·종료일)은 값을 채워 주세요.");
  });

  it("기간이 거꾸로면 종료일 칸을 알려 준다", () => {
    const fields = withInput("start", "2030-01-01");
    const result = termsToSave(fields);

    expect(result.confirmed).toBeNull();
    expect(result.field).toBe("end");
  });

  it("고친 값도 그대로 확인값이 된다", () => {
    const result = termsToSave(withInput("rent", "250"));

    expect(sent(result.confirmed!, "monthly_rent")).toBe(2_500_000);
  });
});

describe("계약 기간", () => {
  it.each([
    ["2027-01-01", "2028-12-31", "2년"],
    ["2027-01-01", "2027-12-31", "1년"],
    ["2027-01-15", "2027-02-14", "1개월"],
    ["2027-01-31", "2027-02-27", "1개월"],
    ["2027-01-01", "2027-01-15", "15일"],
    ["2027-01-01", "2028-12-15", "1년 11개월 15일"],
    ["2027-01-01", "2028-03-05", "1년 2개월 5일"],
    ["2027-01-01", "2027-12-15", "11개월 15일"],
  ])("%s ~ %s 는 %s", (start, end, expected) => {
    const period = contractPeriod(start, end);
    expect(period && formatPeriod(period)).toBe(expected);
  });

  it.each([
    ["", "2027-01-01"],
    ["2027-01-01", "2027-01-01"],
    ["2027-02-01", "2027-01-01"],
  ])("날짜가 없거나 순서가 틀리면 계산하지 않는다", (start, end) => {
    expect(contractPeriod(start, end)).toBeNull();
  });
});

describe("조건 카드와 진행 카운트", () => {
  it("시작일·종료일만 한 카드다", () => {
    expect(termCards(createContractFields()).map((card) => card.map((field) => field.key))).toEqual([
      ["deposit"],
      ["rent"],
      ["mgmt"],
      ["vat"],
      ["start", "end"],
      ["raise"],
      ["penalty"],
      ["restore"],
    ]);
  });

  it.each([
    ["예시 칸", createContractFields()],
    ["서버 예시 조건", fieldsFromTerms(sampleContractDetail().terms)],
  ])("%s: 값 있는 6개를 모두 확인하면 6개 중 6개다", (_name, fields) => {
    expect(confirmationProgress(fields)).toEqual({ total: 6, confirmed: 0, empty: 2 });
    expect(confirmationProgress(confirmAllCards(fields))).toEqual({ total: 6, confirmed: 6, empty: 2 });
  });

  it("날짜가 하나만 있으면 계약 기간은 확인하지 않는다", () => {
    const fields = confirmAllCards(
      createContractFields().map((field) => (field.key === "end" ? { ...field, input: "" } : field)),
    );

    expect(byKey(fields, "start").ok).toBe(false);
    expect(byKey(fields, "end").ok).toBe(false);
    expect(confirmationProgress(fields)).toEqual({ total: 5, confirmed: 5, empty: 3 });
  });

  it("접어 둔 세부 조건도 확인하면 읽은 값 그대로 저장한다", () => {
    const early = { allowed: false, penalty_amount: null, notice_months: 3, penalty_covers_remaining_rent: null };
    const restoration = { scope: "공실 상태", estimated_cost: null };
    const fields = confirmAllCards(
      fieldsFromTerms([
        term("monthly_rent", { extracted_value: 3_000_000 }),
        term("start_date", { extracted_value: "2027-01-01" }),
        term("end_date", { extracted_value: "2028-12-31" }),
        term("early_termination", { extracted_value: early }),
        term("restoration", { extracted_value: restoration }),
      ]),
    );

    expect(sent(fields, "early_termination")).toEqual(early);
    expect(sent(fields, "restoration")).toEqual(restoration);
  });

  it("세부 조건 요약은 값이 있는 것만 잇는다", () => {
    const [penalty, restore] = ["penalty", "restore"].map((key) => byKey(createContractFields(), key));
    if (!penalty || !restore) throw new Error("예시 칸이 없다");

    expect(detailSummary({ ...penalty, detail: { allowed: "no", noticeMonths: "3" } })).toBe(
      "중도해지 불가 · 3개월 전 통보",
    );
    expect(detailSummary({ ...penalty, detail: { coversRent: "yes" } })).toBeNull();
    expect(detailSummary({ ...restore, detail: { scope: " 공실 상태 " } })).toBe("범위: 공실 상태");
    expect(detailSummary({ ...restore, detail: { scope: " " } })).toBeNull();
    expect(detailSummary(byKey(createContractFields(), "rent"))).toBeNull();
  });
});

describe("날짜 입력", () => {
  it.each([
    ["20270101", "2027-01-01"],
    ["2027", "2027"],
    ["20270", "2027-0"],
    ["2027-0", "2027-0"],
    ["2027-", "2027"],
    ["202701011234", "2027-01-01"],
    ["2027.1.5", "2027-01-05"],
    ["2027/12/31.", "2027-12-31"],
    ["가나다", ""],
  ])("%s 는 %s 로 적는다", (raw, expected) => {
    expect(formatDateInput(raw)).toBe(expected);
  });

  it.each([
    ["2027-01-01", 1, "2027-12-31"],
    ["2027-01-01", 2, "2028-12-31"],
    ["2027-03-15", 3, "2030-03-14"],
    ["2028-02-29", 1, "2029-02-27"],
  ])("%s 부터 %i년 계약의 종료일은 %s 이고 기간이 딱 떨어진다", (start, years, end) => {
    expect(endDateAfter(start, years)).toBe(end);
    expect(contractPeriod(start, end)).toEqual({ months: years * 12, days: 0 });
  });

  it("달력은 칸의 날짜를 그 날 로컬 자정으로 받는다", () => {
    const date = dateFromInput("2027-03-01");

    expect([date?.getFullYear(), date?.getMonth(), date?.getDate(), date?.getHours()]).toEqual([2027, 2, 1, 0]);
  });

  it.each(["", "2027-0", "2027-02-30", "20270301"])("덜 쳤거나 없는 날짜 %j 는 달력에서 고른 날이 없다", (input) => {
    expect(dateFromInput(input)).toBeUndefined();
  });

  it.each([
    [new Date(2027, 2, 1), "2027-03-01"],
    [new Date(2028, 1, 29, 23, 59), "2028-02-29"],
    [new Date(2030, 11, 31), "2030-12-31"],
  ])("달력에서 고른 %s 는 숫자로 친 것과 같은 %s 로 넣는다", (date, expected) => {
    expect(inputFromDate(date)).toBe(expected);
    expect(formatDateInput(expected.replace(/-/g, ""))).toBe(expected);
  });

  it("달력에서 고른 시작일로도 1·2·3년 종료일을 만든다", () => {
    const start = inputFromDate(new Date(2027, 2, 1));

    expect(endDateAfter(start, 2)).toBe("2029-02-28");
    expect(inputFromDate(dateFromInput("2029-02-28") ?? new Date(0))).toBe("2029-02-28");
  });

  it("시작일이 날짜가 아니면 종료일을 만들지 않는다", () => {
    expect(endDateAfter("2027-01", 1)).toBeNull();
    expect(endDateAfter("2027-02-30", 1)).toBeNull();
  });

  it.each([
    ["", "", null],
    ["2027-01-01", "2028-1", null],
    ["2027-01-01", "2028-12-31", null],
    ["2027-13-01", "", "날짜를 확인해 주세요."],
    ["2027-01-01", "2026-12-31", "종료일은 시작일보다 뒤여야 해요."],
  ])("%s ~ %s 의 문제를 알린다", (start, end, problem) => {
    expect(periodProblem(start, end)).toBe(problem);
  });
});

describe("손익 반영값", () => {
  it("확인한 칸만 넣고 개월 수는 날짜로 계산한다", () => {
    const applied = appliedFromFields(confirmed({ penalty: {} }));

    expect(applied).toEqual({
      rent: 300,
      start: "2027-01-01",
      end: "2028-12-31",
      term: 24,
      penaltyAllowed: "yes",
      penaltyCovers: "yes",
    });
    expect(penaltyOverlap(applied, false)).toBe(true);
    expect(penaltySummary(applied)).toBe("중도해지 가능 · 남은 월세 포함");
  });

  it("원 단위 칸의 금액은 만원으로 바꾼다", () => {
    expect(appliedFromFields(confirmed({ rent: { unit: "원", input: "2235500" } })).rent).toBe(223.55);
  });

  it("확인한 포함·별도는 진단 입력보다 앞서고, 확인하지 않으면 진단 입력을 따른다", () => {
    expect(penaltyOverlap({ penaltyCovers: "no" }, true)).toBe(false);
    expect(penaltyOverlap({ penaltyCovers: "yes" }, false)).toBe(true);
    expect(penaltyOverlap({ penalty: 500 }, true)).toBe(true);
    expect(penaltyOverlap({ penalty: 500 }, false)).toBe(false);
  });

  it("예전 기록의 글자 위약금도 남은 월세와 겹치는지 읽는다", () => {
    expect(penaltyOverlap({ penalty: "잔여 기간 차임 전액" }, false)).toBe(true);
    expect(penaltySummary({})).toBeUndefined();
  });
});

describe("예전 분석기록", () => {
  const old: ContractField[] = [
    {
      key: "term",
      label: "계약 기간",
      unit: "개월",
      numeric: true,
      value: 24,
      conf: 0.9,
      src: "24개월",
      ok: true,
      input: "24",
    },
    {
      key: "penalty",
      label: "중도해지 위약금",
      unit: "",
      numeric: false,
      value: null,
      conf: 0.8,
      src: "잔여 차임",
      ok: true,
      input: "잔여 기간 차임 전액",
    },
  ];

  it("개월 칸은 빈 시작일·종료일로 바꾸고 다시 확인받는다", () => {
    const fields = upgradeContractFields(old);

    expect(fields.map((field) => field.key)).toEqual(["start", "end", "penalty"]);
    expect(fields.every((field) => !field.ok && field.input === "")).toBe(true);
    expect(byKey(fields, "penalty").detail?.coversRent).toBe("yes");
  });

  it("지금 구성의 칸은 바꾸지 않는다", () => {
    const fields = createContractFields();

    expect(upgradeContractFields(fields)).toEqual(fields);
  });
});

describe("연결한 진단 표시", () => {
  it("주소·업종·입력 월세를 보여 준다", () => {
    expect(
      diagnosisHeadline({
        kind: "ready",
        address: "서울 마포구 양화로 160",
        categoryId: "cafe",
        monthlyRentKrw: 2_500_000,
        rentVatIncluded: false,
      }),
    ).toBe("서울 마포구 양화로 160 · 카페 · 입력 월세 250만원 (부가세 별도)");
  });

  it("연결이 없으면 다른 선택값 대신 연결 없음을 보여 준다", () => {
    expect(diagnosisHeadline({ kind: "none" })).toBe("진단 연결 없음");
  });
});

describe("조회·저장 실패", () => {
  const apiError = (status: number, code: string | null = null) =>
    new ApiError(errorKindFromStatus(status), status, code);

  it("조회가 503 이면 예시 보기를 제안한다", () => {
    expect(loadFailure(apiError(503))).toEqual({ kind: "example" });
  });

  it.each([404, 422])("조회 %s 은 계약 없음으로 알리고 다시 시도하지 않는다", (status) => {
    expect(loadFailure(apiError(status))).toMatchObject({ kind: "message", retry: false });
  });

  it("연결 실패는 예시로 바꾸지 않고 다시 시도하게 한다", () => {
    expect(loadFailure(new ApiError("network", null))).toMatchObject({ kind: "message", retry: true });
  });

  it("저장이 503 이면 입력이 남았다고만 알린다", () => {
    expect(saveFailure(apiError(503)).description).toContain("그대로");
  });

  it.each([
    [409, "contract_processing", "분석 중"],
    [409, "contract_failed", "실패"],
    [422, "terms_incomplete", "빠졌어요"],
    [422, "invalid_term", "형식"],
  ])("저장 %s %s 의 사유를 알린다", (status, code, title) => {
    expect(saveFailure(apiError(status, code)).title).toContain(title);
  });
});

describe("원본 미리보기", () => {
  it("이미지는 그리고 PDF 는 내장 보기가 있을 때만 그린다", () => {
    expect(previewKind("image/png", false)).toBe("image");
    expect(previewKind("application/pdf", true)).toBe("pdf");
    expect(previewKind("application/pdf", false)).toBe("unsupported");
    expect(previewKind("text/html", true)).toBe("unsupported");
  });

  it("예시 본문은 같은 근거 문장을 한 번만 쓴다", () => {
    const lines = exampleContractLines(createContractFields());

    expect(lines.filter((line) => line.includes("2027년 1월 1일"))).toHaveLength(1);
  });

  const render = (source: "example" | "server", files: File[]) =>
    renderToStaticMarkup(createElement(ContractPreview, { source, files }));
  const file = new File(["x"], "가상계약서.png", { type: "image/png" });

  it("예시에서는 고른 파일을 분석 안 됨으로 따로 둔다", () => {
    const html = render("example", [file]);

    expect(html).toContain("예시 계약서 원문 보기");
    expect(html).toContain("분석 안 됨");
  });

  it("실제 계약에는 예시 원문을 섞지 않는다", () => {
    expect(render("server", [file])).not.toContain("예시 계약서");
    expect(render("server", [])).toContain("원본 미리보기가 없어요");
  });
});

describe("A16·A17 호출과 예시 응답", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    resetSampleContracts();
  });

  it("실제 모드에서는 계약 ID 로 조회하고 조건을 PATCH 로 보낸다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "live");
    const fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify(sampleContractDetail())));
    vi.stubGlobal("fetch", fetchMock);
    const body = buildTermsRequest(confirmed()).body!;

    await getContract(SAMPLE_CONTRACT_ID);
    await updateContractTerms(SAMPLE_CONTRACT_ID, body);

    const [[getUrl, get], [patchUrl, patch]] = fetchMock.mock.calls as [string, RequestInit][];
    expect(getUrl).toMatch(new RegExp(`/api/v1/contracts/${SAMPLE_CONTRACT_ID}$`));
    expect(get?.method).toBe("GET");
    expect(patchUrl).toMatch(new RegExp(`/api/v1/contracts/${SAMPLE_CONTRACT_ID}/terms$`));
    expect(patch?.method).toBe("PATCH");
    expect(JSON.parse(String(patch?.body))).toEqual(body);
  });

  const call =
    (method: "GET" | "PATCH", path: string, body?: unknown, authenticated = true) =>
    () =>
      findMock(method, path)?.({ method, path, query: new URLSearchParams(), body, authenticated });
  const detailPath = `/api/v1/contracts/${SAMPLE_CONTRACT_ID}`;

  it("A16 예시는 로그인한 예시 계약만 돌려준다", () => {
    expect(call("GET", detailPath)()).toEqual(sampleContractDetail());
    expect(call("GET", "/api/v1/contracts/other")).toThrow(expect.objectContaining({ status: 404 }));
    expect(call("GET", detailPath, undefined, false)).toThrow(expect.objectContaining({ status: 401 }));
  });

  it("A16 예시의 값은 예시 계약서 칸과 같다", () => {
    const fromServer = fieldsFromTerms(sampleContractDetail().terms);

    expect(fromServer.map((field) => [field.key, field.input, field.detail?.coversRent])).toEqual(
      createContractFields().map((field) => [field.key, field.input, field.detail?.coversRent]),
    );
  });

  it("A17 예시는 확인값을 반영하고 필수 조건이 없으면 422 다", () => {
    const path = `${detailPath}/terms`;
    const body = buildTermsRequest(confirmed()).body!;

    expect(call("PATCH", path, body)()).toMatchObject({ status: "confirmed" });
    expect(call("PATCH", path, { terms: [], complete: true })).toThrow(
      expect.objectContaining({ status: 422, code: "terms_incomplete" }),
    );
  });
});

describe("계약 조건 더하기 버튼", () => {
  it("보증금은 +100만원·+500만원·+1000만원에 +1억원 버튼을 더 둔다", () => {
    const html = renderForm(createContractFields());
    const group = html.match(/<div[^>]*aria-label="보증금 더하기"[^>]*>.*?<\/div>/)?.[0] ?? "";
    expect(group).not.toBe("");
    for (const label of ["+100만원", "+500만원", "+1000만원", "+1억원"]) expect(group).toContain(`>${label}</button>`);
  });

  it("중도해지 위약금은 월세처럼 +1만원·+10만원·+50만원·+100만원 버튼을 둔다", () => {
    const html = renderForm(createContractFields());
    const group = html.match(/<div[^>]*aria-label="중도해지 위약금 더하기"[^>]*>.*?<\/div>/)?.[0] ?? "";
    expect(group).not.toBe("");
    for (const label of ["+1만원", "+10만원", "+50만원", "+100만원"]) expect(group).toContain(`>${label}</button>`);
  });
});

describe("선택 칩의 모름 (SCRUM-326)", () => {
  it("월세 부가세와 중도해지 칩 3묶음은 같은 너비 3칸의 radiogroup 이고 다시 눌러 해제하는 토글이 없다", () => {
    const html = renderForm(createContractFields());

    expect(html.split('role="radiogroup"').length - 1).toBe(3);
    expect(html.split('class="grid grid-cols-3 gap-2"').length - 1).toBe(3);
    for (const group of html.match(/<div role="radiogroup".*?<\/div>/g) ?? []) {
      expect(group).not.toContain("aria-pressed");
      expect(group).toContain("justify-center");
      expect(group).toContain("min-h-11");
    }
    expect(html).toContain(">포함</label>");
    expect(html).not.toContain("월세에 포함");
    expect(html.split(">모름</label>").length - 1).toBe(3);
  });

  it("빈 값이면 '모름'이 고른 칩으로 보인다", () => {
    const fields = createContractFields().map((field) =>
      field.key === "vat"
        ? { ...field, input: "" }
        : field.key === "penalty"
          ? { ...field, detail: { ...field.detail, allowed: "" as const, coversRent: "" as const } }
          : field,
    );

    expect(choices(renderForm(fields)).filter((choice) => choice.endsWith(":true"))).toEqual([
      "모름:true",
      "모름:true",
      "모름:true",
    ]);
  });

  it("A16 값이 null 이면 다시 열었을 때 '모름'(빈 값)이다", () => {
    const fields = fieldsFromTerms([
      term("rent_vat_included", { confirmed_value: null }),
      term("early_termination", {
        confirmed_value: {
          allowed: null,
          penalty_amount: 1_000_000,
          notice_months: null,
          penalty_covers_remaining_rent: null,
        },
      }),
    ]);

    expect(byKey(fields, "vat").input).toBe("");
    expect(byKey(fields, "penalty").detail).toMatchObject({ allowed: "", coversRent: "" });
  });

  it("'모름'을 고르고 저장하면 A17 본문의 값이 null 이다", () => {
    const fields = confirmed({
      vat: { input: "" },
      penalty: { input: "300", detail: { allowed: "", coversRent: "", noticeMonths: "" } },
    });

    expect(sent(fields, "rent_vat_included")).toBeNull();
    expect(sent(fields, "early_termination")).toMatchObject({ allowed: null, penalty_covers_remaining_rent: null });
  });
});

describe("조건 확인 화면", () => {
  /** 화면에 `part` 가 나오는 횟수 */
  const count = (html: string, part: string) => html.split(part).length - 1;
  const patched = (key: string, patch: Partial<ContractField>) =>
    createContractFields().map((field) => (field.key === key ? { ...field, ...patch } : field));

  it("확인이 필요한 항목을 위로 올려 먼저 보여 준다 (SCRUM-380)", () => {
    const html = renderForm(patched("rent", { needsInput: true }));

    expect(html).toMatch(/확인이 필요한 항목 \d+개/);
    expect(html.indexOf("확인이 필요한 항목")).toBeLessThan(html.indexOf("자동으로 읽은 항목"));
    // 확인이 필요한 월세 카드가 다른 카드보다 위에 있다
    expect(html.indexOf('data-term-keys="rent"')).toBeLessThan(html.indexOf("자동으로 읽은 항목"));
  });

  it("확인이 필요한 항목이 없으면 제목 없이 그대로 보여 준다", () => {
    const html = renderForm(createContractFields().map((field) => ({ ...field, needsInput: false, conf: 100 })));

    expect(html).not.toContain("확인이 필요한 항목");
  });

  it("조건 8개를 카드로 보여 주고 시작일·종료일은 계약 기간 카드 하나에 묶는다", () => {
    const html = renderForm(createContractFields());

    expect(count(html, "<li")).toBe(8);
    expect(html).toContain("원문: “");
  });

  it("항목별 확인 체크·일괄 확인 버튼·진행 카운트가 없다 (SCRUM-312)", () => {
    const html = renderForm(createContractFields());

    expect(html).not.toContain("이 값 확인함");
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("모두 확인");
    expect(html).not.toMatch(/\d+개 중/);
  });

  it("저장 버튼은 하나이고 저장 뒤에 바뀌는 버튼은 없다", () => {
    const html = renderForm(createContractFields());

    expect(count(html, 'data-coach="contract-terms-submit"')).toBe(1);
    expect(html).not.toContain("반영 결과 보기");
  });

  it("확인 팝업은 저장 버튼을 누르기 전에는 그리지 않는다", () => {
    const html = renderForm(createContractFields());

    expect(html).not.toContain("이 값으로 검토할까요?");
    expect(html).not.toContain("이대로 검토하기");
  });

  it("두 날짜의 신뢰도와 근거가 같으면 한 번만 보여 준다", () => {
    const html = renderForm(createContractFields());

    expect(count(html, "신뢰도 96%")).toBe(1);
    expect(count(html, "임대차 기간은 2027년 1월 1일부터")).toBe(1);
  });

  it("두 날짜의 신뢰도가 다르면 날짜마다 보여 준다", () => {
    const html = renderForm(patched("end", { conf: 0.5, input: "" }));

    expect(html).toContain("신뢰도 96%");
    expect(html).toContain("신뢰도 50% · 직접 입력");
    expect(count(html, "임대차 기간은 2027년 1월 1일부터")).toBe(2);
    expect(html).not.toContain(">2년</span>");
  });

  it("날짜는 숫자 8자리 칸을 두고, 달력은 칸을 누르기 전에는 그리지 않는다", () => {
    const html = renderForm(createContractFields());

    expect(count(html, 'placeholder="숫자 8자리"')).toBe(2);
    expect(html).not.toContain('type="date"');
    expect(html).not.toContain('data-slot="calendar"');
    expect(count(html, 'aria-haspopup="dialog"')).toBe(2);
    expect(html).toContain('value="2027-01-01"');
    expect(html).toContain('value="2028-12-31"');
    // 칸이 날짜 이름 바로 아래에 있어 따로 달력 버튼이 없다
    expect(html).not.toContain("달력에서 고르기");
  });

  it("날짜 칸은 가운데 정렬에 좌우 여백이 같다", () => {
    const inputs = renderForm(createContractFields()).match(/<input[^>]*placeholder="숫자 8자리"[^>]*>/g) ?? [];

    expect(inputs).toHaveLength(2);
    for (const input of inputs) {
      const classes = /class="([^"]*)"/.exec(input)?.[1]?.split(" ") ?? [];
      expect(classes).toEqual(expect.arrayContaining(["text-center", "px-2"]));
    }
  });

  it("계산한 기간은 제목 옆 배지로 한 번만 보여 준다", () => {
    const html = renderForm(createContractFields());

    expect(count(html, ">2년</span>")).toBe(1);
    expect(html.indexOf(">2년</span>")).toBeGreaterThan(html.indexOf(">계약 기간</span>"));
    expect(html.indexOf(">2년</span>")).toBeLessThan(html.indexOf('placeholder="숫자 8자리"'));
    expect(html).not.toContain("시작일·종료일로 계산");
  });

  it("1·2·3년 버튼은 시작일이 있어야 누르고, 지금 종료일과 같은 것을 표시한다", () => {
    const buttons = (html: string) => html.match(/<button[^>]*>[123]년<\/button>/g) ?? [];
    const filled = buttons(renderForm(createContractFields()));
    const empty = buttons(renderForm(patched("start", { input: "" })));

    expect(filled.map((button) => button.includes('aria-pressed="true"'))).toEqual([false, true, false]);
    expect(empty).toHaveLength(3);
    for (const button of empty) expect(button).toContain('disabled=""');
  });

  it("계산에 쓰지 않는 세부 조건은 접고, 위약금의 남은 월세 포함은 펼쳐 둔다", () => {
    const html = renderForm(createContractFields());

    expect(count(html, "<details")).toBe(2);
    expect(html).not.toMatch(/<details[^>]* open/);
    // 확인이 필요한 카드가 위로 올라가도, 한 카드 안에서는 남은 월세 포함이 먼저고 세부 조건이 접힌다
    const overlap = html.indexOf("위약금에 남은 월세·관리비 포함");
    expect(html.indexOf("<details", overlap)).toBeGreaterThan(overlap);
    expect(html.lastIndexOf("<details", html.indexOf("중도해지 가능 여부"))).toBeGreaterThan(overlap);
    expect(html).toContain("세부 조건 고치기 (선택)");
    expect(html).toContain(">중도해지 가능</p>");
    expect(html).toContain("원상복구 범위 적기 (선택)");
  });

  it("읽은 원상복구 범위는 접힌 채로 보여 준다", () => {
    const html = renderForm(patched("restore", { detail: { scope: "공실 상태" } }));

    expect(html).toContain(">범위: 공실 상태</p>");
    expect(html).toContain("원상복구 범위 고치기 (선택)");
  });

  it("기획서에 없는 빈칸 안내는 두지 않는다", () => {
    const html = renderForm(fieldsFromTerms([]));

    expect(html).not.toContain("모르면 비워 두세요");
    expect(html).not.toContain("비움");
  });

  it("드롭박스 없이 선택 버튼으로 고른 값을 표시한다", () => {
    const html = renderForm(createContractFields());

    expect(html).not.toContain("<select");
    expect(choices(html)).toEqual([
      "포함:false",
      "별도:true",
      "모름:false",
      "포함:true",
      "별도:false",
      "모름:false",
      "가능:true",
      "불가:false",
      "모름:false",
    ]);
  });

  it("선택 버튼은 체크 아이콘 없는 둥근 칩이고 고른 칩만 브랜드 색이다", () => {
    const html = renderForm(createContractFields());
    // 부가세, 남은 월세 포함, 중도해지 가능 여부의 칩 (모름 포함 3칸씩)
    const chips = html.match(/<label[^>]*><input type="radio"[^>]*\/>[^<]+<\/label>/g) ?? [];

    expect(chips).toHaveLength(9);
    for (const chip of chips) {
      expect(chip).toContain("rounded-full");
      expect(chip).not.toContain("<svg");
      expect(chip.includes("bg-primary font-bold")).toBe(chip.includes('checked=""'));
    }
  });

  it("부가세 값이 없으면 '모름'이 골라져 있고 직접 고칠 수 있다 (SCRUM-326)", () => {
    const empty = renderForm(fieldsFromTerms([term("rent_vat_included", { confidence: 0.93 })]));

    expect(choices(empty).slice(0, 3)).toEqual(["포함:false", "별도:false", "모름:true"]);
    expect(empty).toContain("신뢰도 93% · 직접 입력");
  });

  it("접기 버튼은 화살표 없이 두고, 범위 입력 칸은 제목을 겹쳐 보여 주지 않는다", () => {
    const html = renderForm(patched("restore", { detail: { scope: "공실 상태" } }));

    for (const summary of html.match(/<summary.*?<\/summary>/g) ?? []) expect(summary).not.toContain("<svg");
    expect(html).toContain('<textarea aria-label="원상복구 범위"');
    expect(html).not.toContain(">원상복구 범위</label>");
  });

  const loadView = (failure: LoadFailure) =>
    renderToStaticMarkup(
      createElement(ContractLoadView, { failure, onRetry: vi.fn(), onShowExample: vi.fn(), onUploadNew: vi.fn() }),
    );

  it("조회 503 은 예시 데이터임을 알리고 버튼으로만 넘어간다", () => {
    const html = loadView({ kind: "example" });

    expect(html).toContain("예시 데이터");
    expect(html).toContain("예시 결과 보기");
  });

  it("그 밖의 조회 실패에는 예시 보기를 두지 않는다", () => {
    expect(loadView(loadFailure(new ApiError("not_found", 404)))).not.toContain("예시 결과 보기");
  });
});
