import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ContractComparison } from "@/components/screens/contract-comparison";
import { ContractResultContent, UnlinkedNotice } from "@/components/screens/contract-server-result";
import { ContractServerTerms } from "@/components/screens/contract-server-review";
import { applyContract, type ContractApplication, type ContractDetail } from "@/lib/api/contracts";
import { ApiError, errorKindFromStatus } from "@/lib/api/errors";
import { findMock } from "@/lib/api/mock";
import {
  buildApplyRequest,
  EMPTY_EXIT_FORM,
  exitFormFrom,
  profitRows,
  resultStage,
  termChangeRows,
  termsConfirmSummary,
  UNKNOWN_LABEL,
  type ExitForm,
} from "@/lib/contract-apply";
import { applyFailure } from "@/lib/contract-failure";
import { IDLE_POLL } from "@/lib/contract-progress";
import { buildTermsRequest, termsToSave } from "@/lib/contract-terms";
import { NOT_ENTERED } from "@/lib/diagnosis-summary";
import { estimateLoss, type LossInput } from "@/lib/mock/contract-apply";
import {
  resetSampleContracts,
  SAMPLE_CONTRACT_ID,
  SAMPLE_UNLINKED_CONTRACT_ID,
  sampleContractDetail,
} from "@/lib/mock/contracts";
import { createContractFields } from "@/lib/mock/startup/data";
import type { ContractField } from "@/lib/mock/startup/types";

// 휴지통은 기록 목록에서 연 경우(`from=records`)에만 보인다. 테스트마다 바꾼다
const origin = vi.hoisted(() => ({ fromRecords: true }));
vi.mock("@/components/screens/use-from-records", () => ({ useFromRecords: () => origin.fromRecords }));

const apiError = (status: number, code: string | null = null) =>
  new ApiError(errorKindFromStatus(status), status, code);

/** 필수 조건과 고른 조건만 확인하고 값을 바꾼 예시 칸 */
function confirmedFields(patches: Record<string, Partial<ContractField>> = {}): ContractField[] {
  const all: Record<string, Partial<ContractField>> = { rent: {}, start: {}, end: {}, ...patches };
  return createContractFields().map((field) => (all[field.key] ? { ...field, ok: true, ...all[field.key] } : field));
}

type Method = "GET" | "PATCH" | "POST";

/** 예시 응답을 로그인한 사용자로 부른다 */
function mock<T>(method: Method, path: string, body?: unknown, authenticated = true): T {
  const handler = findMock(method, path);
  if (!handler) throw new Error(`${method} ${path} 예시가 없다`);
  return handler({ method, path, query: new URLSearchParams(), body, authenticated }) as T;
}

const detailPath = (id: string) => `/api/v1/contracts/${id}`;
const confirm = (id: string, fields = confirmedFields({ rent: { input: "270" } })) =>
  mock<ContractDetail>("PATCH", `${detailPath(id)}/terms`, buildTermsRequest(fields).body);

const exitBody = {
  exit: {
    month: 12,
    obligation_months: 6,
    restoration_cost: 5_000_000,
    penalty_amount: null,
    penalty_covers_remaining_rent: null,
  },
};
const apply = (id: string, body: unknown = exitBody) =>
  mock<ContractApplication>("POST", `${detailPath(id)}/apply`, body);

/** 스펙 예시(월세 250만 → 270만)를 예시 응답으로 계산한 결과 */
function specExample(): ContractApplication {
  confirm(SAMPLE_CONTRACT_ID);
  return apply(SAMPLE_CONTRACT_ID);
}

const render = (element: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(element);

/** 글자들이 이 순서로 나오는지 */
function expectInOrder(html: string, texts: string[]) {
  const positions = texts.map((text) => html.indexOf(text));
  expect(positions).not.toContain(-1);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
}

beforeEach(() => resetSampleContracts());

describe("종료 조건 입력 (A18 exit)", () => {
  const form = (patch: Partial<ExitForm> = {}): ExitForm => ({
    ...EMPTY_EXIT_FORM,
    month: "12",
    obligationMonths: "6",
    ...patch,
  });

  it("비운 금액과 모름은 null 로 보내 계약값을 쓰게 한다", () => {
    expect(buildApplyRequest(form()).body).toEqual({
      exit: {
        month: 12,
        obligation_months: 6,
        restoration_cost: null,
        penalty_amount: null,
        penalty_covers_remaining_rent: null,
      },
    });
  });

  it("만원 입력을 원 단위로 보내고 0 은 직접 입력한 값이다", () => {
    const { body } = buildApplyRequest(form({ restoration: "500", penalty: "0", coversRent: "no" }));

    expect(body?.exit).toMatchObject({
      restoration_cost: 5_000_000,
      penalty_amount: 0,
      penalty_covers_remaining_rent: false,
    });
    expect(buildApplyRequest(form({ penalty: "1.2345", coversRent: "yes" })).body?.exit).toMatchObject({
      penalty_amount: 12_345,
      penalty_covers_remaining_rent: true,
    });
  });

  it("범위의 양 끝은 받는다", () => {
    expect(buildApplyRequest(form({ month: "1", obligationMonths: "0" })).body).not.toBeNull();
    expect(
      buildApplyRequest(form({ month: "120", obligationMonths: "120", restoration: "1000000" })).body?.exit,
    ).toMatchObject({ month: 120, obligation_months: 120, restoration_cost: 10_000_000_000 });
  });

  it.each([
    ["month", ""],
    ["month", "0"],
    ["month", "121"],
    ["month", "1.5"],
    ["obligationMonths", ""],
    ["obligationMonths", "121"],
    ["restoration", "1000001"],
    ["penalty", "0.00001"],
    ["penalty", "."],
  ] as const)("%s 가 '%s' 면 보내지 않고 그 칸에 사유를 단다", (key, value) => {
    const { body, errors } = buildApplyRequest(form({ [key]: value }));

    expect(body).toBeNull();
    expect(Object.keys(errors ?? {})).toEqual([key]);
  });

  it("지난 계산의 직접 입력값으로 칸을 다시 채운다", () => {
    const exit = {
      month: 24,
      obligation_months: 0,
      restoration_cost: null,
      penalty_amount: 3_000_000,
      penalty_covers_remaining_rent: false,
    };

    expect(exitFormFrom(exit)).toEqual({
      month: "24",
      obligationMonths: "0",
      restoration: "",
      penalty: "300",
      coversRent: "no",
    });
    expect(buildApplyRequest(exitFormFrom(exit)).body?.exit).toEqual(exit);
  });
});

describe("반영 결과 표시", () => {
  it("확인 전·진행 중·실패·연결 없음을 구분한다", () => {
    expect(resultStage({ status: "processing", diagnosis_id: null })).toBe("processing");
    expect(resultStage({ status: "failed", diagnosis_id: null })).toBe("failed");
    expect(resultStage({ status: "needs_review", diagnosis_id: null })).toBe("needs_review");
    expect(resultStage({ status: "confirmed", diagnosis_id: null })).toBe("unlinked");
    expect(resultStage({ status: "confirmed", diagnosis_id: "d1" })).toBe("comparable");
  });

  it("조건 차이의 원래 값을 읽기 쉽게 쓴다", () => {
    const rows = termChangeRows([
      { term_key: "monthly_rent", before: 2_500_000, after: 2_712_345, affects_profit: true },
      { term_key: "rent_vat_included", before: false, after: true, affects_profit: true },
      { term_key: "start_date", before: null, after: "2027-01-01", affects_profit: false },
      { term_key: "annual_increase_rate", before: null, after: 0.07, affects_profit: true },
      {
        term_key: "early_termination",
        before: null,
        after: { allowed: true, penalty_amount: 3_000_000, notice_months: 2, penalty_covers_remaining_rent: false },
        affects_profit: true,
      },
      {
        term_key: "restoration",
        before: null,
        after: { scope: "바닥 철거", estimated_cost: null },
        affects_profit: true,
      },
    ]);

    expect(rows.map((row) => [row.label, row.before, row.after])).toEqual([
      ["월세 (차임)", "250만원", "2,712,345원"],
      ["월세 부가세", "월세와 별도", "월세에 포함"],
      ["계약 시작일", "진단 입력 없음", "2027-01-01"],
      ["연 월세 인상률", "진단 입력 없음", "7%"],
      ["중도해지 위약금", "진단 입력 없음", "중도해지 가능 · 위약금 300만원 · 2개월 전 통보 · 남은 월세 별도"],
      ["원상복구비", "진단 입력 없음", "바닥 철거"],
    ]);
    expect(rows[2]?.affectsProfit).toBe(false);
  });

  it("손익분기 → 월손익 → 예상 손실 순서이고, 서버가 비운 값은 줄을 만들지 않는다", () => {
    const application = specExample();

    expect(profitRows(application).map((row) => row.label)).toEqual([
      "손익분기 매출",
      "예상 월손익",
      "12개월 차에 그만두면 예상 손실",
    ]);
    const withoutSales = {
      ...application,
      before: { ...application.before, monthly_profit: null, estimated_loss: null },
      after: { ...application.after, monthly_profit: null, estimated_loss: null },
    };
    expect(profitRows(withoutSales).map((row) => row.label)).toEqual(["손익분기 매출"]);

    const html = render(createElement(ContractComparison, { application: withoutSales }));
    expect(html).toContain("예상 월매출이 없어");
    expect(html).not.toContain("차에 그만두면 예상 손실");
  });

  it("조건 차이 → 손익 전후 → 가정 순서로 보여 주고 보증금·생존확률 안내를 둔다", () => {
    const html = render(createElement(ContractComparison, { application: specExample() }));

    expectInOrder(html, [
      "내 진단 입력과 계약서 조건의 차이",
      "손익 전후 변화",
      "손익분기 매출",
      "예상 월손익",
      "차에 그만두면 예상 손실",
      "계산 가정",
      "보증금을 돌려받지 못하면 손실이 더 커질 수 있어요",
      "생존확률은 바뀌지 않아요",
    ]);
    expect(html).toContain("월세의 부가세 포함 여부는 진단 입력을 따름");
    expect(html).toContain('aria-label="1,200만원"');
  });

  it("조건 차이는 항목·내 입력·계약서 세 칸 표로 보여 준다 (SCRUM-308)", () => {
    const html = render(createElement(ContractComparison, { application: specExample() }));

    expect(html).toContain("<table");
    expectInOrder(html, [">항목</th>", ">내 입력</th>", ">계약서</th>", "월세", "250만원"]);
  });

  it("다른 조건이 없으면 그렇게 적는다", () => {
    const application = { ...specExample(), term_changes: [] };

    expect(render(createElement(ContractComparison, { application }))).toContain("다른 확인 조건이 없어요");
  });
});

describe("A18 실패 처리", () => {
  it("계약 상태가 바뀐 오류는 그 상태로 보낸다", () => {
    expect(applyFailure(apiError(409, "contract_not_linked"))).toEqual({ kind: "unlinked" });
    expect(applyFailure(apiError(409, "contract_not_confirmed"))).toEqual({ kind: "needs_review" });
    expect(applyFailure(apiError(409, "contract_failed"))).toEqual({ kind: "failed" });
    expect(applyFailure(apiError(404, "not_found"))).toEqual({ kind: "not_found" });
  });

  it.each([
    [apiError(503), "지금은 계산할 수 없어요"],
    [apiError(422, "validation_error"), "계산할 수 없는 값이 있어요"],
    [apiError(429, "rate_limited"), "요청이 많아요"],
    [apiError(403, "terms_not_agreed"), "약관 동의가 필요해요"],
    [new ApiError("network", null), "인터넷 연결을 확인해 주세요"],
  ])("그 밖의 실패(%#)는 입력을 두고 알린다", (error, title) => {
    expect(applyFailure(error)).toMatchObject({ kind: "message", title });
  });

  it("보는 동안 풀린 연결과 처음부터 없는 연결의 안내가 다르다", () => {
    expect(render(createElement(UnlinkedNotice, { reason: "expired" }))).toContain("비교가 사라졌어요");
    const never = render(createElement(UnlinkedNotice, { reason: "never" }));
    expect(never).toContain("내 창업진단 내역과 연결해 보세요");
    expect(never).toContain("만료되거나 삭제돼");
    expect(never).toContain("손익이 전후로 얼마나 달라지는지");
    expect(render(createElement(UnlinkedNotice, { reason: "released" }))).toContain("진단 연결을 풀었어요");
  });
});

describe("S08 화면 상태", () => {
  const content = (detail: ContractDetail) =>
    render(
      createElement(ContractResultContent, {
        detail,
        poll: IDLE_POLL,
        onCheck: vi.fn(),
        onReload: vi.fn(),
        onReupload: vi.fn(),
        onUploadNew: vi.fn(),
        onStartDiagnosis: vi.fn(),
        onDeleteBusyChange: vi.fn(),
        onDeleted: vi.fn(),
      }),
    );
  const stored = () => mock<ContractDetail>("GET", detailPath(SAMPLE_CONTRACT_ID));

  it("확인 전 계약은 조건 확인으로 안내하고 계산하지 않는다", () => {
    const html = content(sampleContractDetail());

    expect(html).toContain("조건 확인을 먼저 마쳐 주세요");
    expect(html).toContain(`href="/contract/review?id=${SAMPLE_CONTRACT_ID}&amp;from=records"`);
    expect(html).not.toContain("전후 비교 보기");
  });

  it("반영 결과가 없으면 종료 조건만 받는다", () => {
    confirm(SAMPLE_CONTRACT_ID);
    const html = content(stored());

    expect(html).toContain("종료 시점 (개업 후)");
    expect(html).toContain("종료 후 남은 의무 기간");
    expect(html).toContain("전후 비교 보기");
    expect(html).not.toContain("손익 전후 변화");
    // 종료 조건의 포함 여부 칩은 S07 과 달리 모름 없이 다시 눌러 해제한다 (SCRUM-326)
    expect(html).toContain("aria-pressed");
    expect(html).not.toContain('role="radiogroup"');
  });

  it("지난 반영 결과가 있으면 비교를 먼저 보여 주고 다시 계산할 수 있다", () => {
    specExample();
    const html = content(stored());

    expectInOrder(html, ["손익 전후 변화", "종료 조건 바꿔 다시 계산", "다시 계산하기"]);
    expect(html).toContain('value="500"');
    expect(html).toContain("법률 자문이 아닌 검토 보조입니다");
    // 다시 계산하기는 보조 버튼이고, 결과 화면 하단의 큰 삭제 버튼 대신 상단 아이콘만 있다 (SCRUM-381)
    expect(html).toMatch(/<button[^>]*border-input[^>]*>(?:(?!<\/button>)[\s\S])*다시 계산하기/);
    expect(html).toContain('aria-label="이 계약 기록 삭제"');
    expect(html).not.toContain(">이 계약 기록 삭제<");
  });

  it("휴지통은 기록 목록에서 연 경우에만 둔다", () => {
    specExample();
    origin.fromRecords = false;
    try {
      expect(content(stored())).not.toContain("이 계약 기록 삭제");
    } finally {
      origin.fromRecords = true;
    }
  });

  it("진단에 연결되지 않은 계약은 지난 결과가 남아 있어도 비교를 숨긴다", () => {
    const application = specExample();
    const html = content({ ...stored(), diagnosis_id: null, application });

    expect(html).toContain("내 창업진단 내역과 연결해 보세요");
    for (const hidden of ["손익 전후 변화", "계약서 조건의 차이", "전후 비교 보기", "다시 계산하기"]) {
      expect(html).not.toContain(hidden);
    }
  });

  it("확인을 마친 계약은 종료 조건 아래에 위험 조항을 보여 준다", () => {
    confirm(SAMPLE_CONTRACT_ID);

    expectInOrder(content(stored()), ["전후 비교 보기", "조항 검토 결과", "조건 다시 확인"]);
  });

  it("진단에 연결되지 않은 계약도 위험 조항은 보여 준다", () => {
    const html = content(confirm(SAMPLE_UNLINKED_CONTRACT_ID));

    expectInOrder(html, [
      "확인한 계약이에요",
      "내 창업진단 내역과 연결해 보세요",
      "조항 검토 결과",
      "확인한 조건 보기",
    ]);
    expect(html).not.toContain("계약 조건을 반영한 손익");
  });

  it.each(["needs_review", "processing", "failed"] as const)("%s 계약은 위험 조항을 보여 주지 않는다", (status) => {
    const html = content({ ...sampleContractDetail(), status });

    expect(html).not.toContain("꼭 확인할 조항");
    expect(html).not.toContain("조항 검토 결과");
    expect(html).not.toContain("중개사에게 물어볼 질문");
  });

  it("분석 중·실패한 계약은 S07 과 같은 진행·실패 화면을 보여 준다", () => {
    const processing = content({ ...sampleContractDetail(), status: "processing", step: "masking" });
    const failed = content({ ...sampleContractDetail(), status: "failed", error_code: "unreadable" });

    expectInOrder(processing, ["계약서를 분석하고 있어요", "개인정보 가리기 단계예요"]);
    expectInOrder(failed, ["분석에 실패했어요", "계약서의 글자를 읽지 못했어요", "다시 올리기"]);
  });
});

describe("S07 → S08 이동", () => {
  const review = (detail: ContractDetail) =>
    render(
      createElement(ContractServerTerms, {
        detail,
        files: [],
        onUploadNew: vi.fn(),
        onDeleteBusyChange: vi.fn(),
        onDeleted: vi.fn(),
      }),
    );

  it("저장한 뒤 따로 누르지 않고 바로 이동하므로 반영 결과 링크 버튼을 두지 않는다", () => {
    const html = review(confirm(SAMPLE_CONTRACT_ID));

    expect(html).not.toContain(`href="/contract/result?id=${SAMPLE_CONTRACT_ID}"`);
    expect(html).toContain("결과보기");
  });

  it("연결이 없는 계약도 버튼 글은 같다 (SCRUM-380)", () => {
    const html = review(confirm(SAMPLE_UNLINKED_CONTRACT_ID));

    expect(html).toContain("결과보기");
    expect(html).not.toContain("위험 조항 검토하기");
    expect(html).not.toContain("저장하고");
  });
});

describe("저장 전 최종 확인 요약 (SCRUM-312)", () => {
  const summaryOf = (fields: ContractField[]) => {
    const confirmed = termsToSave(fields).confirmed!;
    return termsConfirmSummary(buildTermsRequest(confirmed).body!.terms);
  };
  const rowsOf = (fields: ContractField[]) => summaryOf(fields).flatMap((group) => group.rows);

  it("창업진단 요약처럼 묶음으로 나누고, 8개 조건을 계약 기간 한 줄 포함 8줄로 보여 준다", () => {
    const groups = summaryOf(createContractFields());

    expect(groups.map((group) => group.title)).toEqual(["필수 조건", "비용", "해지·원상복구"]);
    expect(rowsOf(createContractFields()).map((row) => row.label)).toEqual([
      "월세 (차임)",
      "계약 기간",
      "보증금",
      "월 관리비",
      "월세 부가세",
      "연 월세 인상률",
      "중도해지 위약금",
      "원상복구비",
    ]);
  });

  it("계약 기간은 시작일 ~ 종료일과 계산한 기간을 한 줄로 쓴다", () => {
    const period = rowsOf(createContractFields()).find((row) => row.label === "계약 기간")!;

    // 날짜 가운데서 줄이 바뀌지 않게 끊기지 않는 하이픈을 쓴다
    expect(period.value).toMatch(/^\d{4}\u2011\d{2}\u2011\d{2} ~ \d{4}\u2011\d{2}\u2011\d{2} \(.+\)$/);
  });

  it("값이 없어 저장하지 않는 항목은 '입력 안 함'이고, 값이 있는 항목은 저장되는 값이다", () => {
    const rows = rowsOf(createContractFields());
    const empty = rows.filter((row) => row.value === NOT_ENTERED);

    // 예시 계약서는 8개 카드 중 2개가 비어 있다(조건 확인 화면과 같은 수)
    expect(empty).toHaveLength(2);
    expect(rows.find((row) => row.label === "월세 (차임)")!.value).not.toBe(NOT_ENTERED);
  });

  it("고르지 않은 칩은 '입력 안 함'이 아니라 '모름'으로 보인다 (SCRUM-326)", () => {
    const fields = createContractFields().map((field) =>
      field.key === "vat"
        ? { ...field, input: "" }
        : field.key === "penalty"
          ? { ...field, input: "300", detail: { ...field.detail, allowed: "" as const, coversRent: "" as const } }
          : field,
    );
    const rows = rowsOf(fields);

    expect(rows.find((row) => row.label === "월세 부가세")!.value).toBe(UNKNOWN_LABEL);
    const penalty = rows.find((row) => row.label === "중도해지 위약금")!.value;
    expect(penalty).toContain("중도해지 모름");
    expect(penalty).toContain("남은 월세 포함 모름");
  });

  it("고친 월세는 고친 값으로 보인다", () => {
    const fields = createContractFields().map((field) => (field.key === "rent" ? { ...field, input: "321" } : field));

    expect(rowsOf(fields).find((row) => row.label === "월세 (차임)")!.value).toContain("321");
  });
});

describe("A18 호출과 예시 응답", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("실제 모드에서는 종료 조건을 POST 로 보낸다", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_MODE", "live");
    const fetchMock = vi.fn().mockImplementation(async () => new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    await applyContract(SAMPLE_CONTRACT_ID, exitBody);

    const [[url, init]] = fetchMock.mock.calls as [string, RequestInit][];
    expect(url).toMatch(new RegExp(`/api/v1/contracts/${SAMPLE_CONTRACT_ID}/apply$`));
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(exitBody);
  });

  it("스펙 예시와 같은 값을 내고 A16 에 가장 최근 결과가 남는다", () => {
    const application = specExample();

    expect(application.before).toEqual({
      monthly_rent: 2_500_000,
      break_even_sales: 11_666_667,
      monthly_profit: 800_000,
      estimated_loss: 21_800_000,
    });
    expect(application.after).toEqual({
      monthly_rent: 2_700_000,
      break_even_sales: 12_000_000,
      monthly_profit: 600_000,
      estimated_loss: 23_000_000,
    });
    // 확인하지 않은 보증금·인상률 등은 넣지 않는다
    expect(application.term_changes.map((change) => change.term_key)).toEqual([
      "monthly_rent",
      "start_date",
      "end_date",
    ]);
    expect(mock<ContractDetail>("GET", detailPath(SAMPLE_CONTRACT_ID)).application).toEqual(application);
  });

  it("조건을 다시 저장하면 이전 반영 결과는 지워진다", () => {
    specExample();

    expect(confirm(SAMPLE_CONTRACT_ID).application).toBeNull();
  });

  it("확인 전·연결 없음·다른 계약·로그인 전은 서버와 같은 오류다", () => {
    expect(() => apply(SAMPLE_CONTRACT_ID)).toThrow(
      expect.objectContaining({ status: 409, code: "contract_not_confirmed" }),
    );
    expect(confirm(SAMPLE_UNLINKED_CONTRACT_ID).diagnosis_id).toBeNull();
    expect(() => apply(SAMPLE_UNLINKED_CONTRACT_ID)).toThrow(
      expect.objectContaining({ status: 409, code: "contract_not_linked" }),
    );
    expect(() => apply("other")).toThrow(expect.objectContaining({ status: 404 }));
    expect(() => mock("POST", `${detailPath(SAMPLE_CONTRACT_ID)}/apply`, exitBody, false)).toThrow(
      expect.objectContaining({ status: 401 }),
    );
  });

  it("확인한 연 인상률이 100% 면 422 다", () => {
    confirm(SAMPLE_CONTRACT_ID, confirmedFields({ raise: { input: "100" } }));

    expect(() => apply(SAMPLE_CONTRACT_ID)).toThrow(expect.objectContaining({ status: 422 }));
  });
});

describe("A18 예시 손실 계산 — 서버와 같은 시험 사례", () => {
  type LossCase = { name: string; input: LossInput; expected: ReturnType<typeof estimateLoss> };
  const shared = JSON.parse(readFileSync(resolve(__dirname, "../../../docs/test-cases/loss.json"), "utf8")) as {
    cases: LossCase[];
  };

  it("사례가 비어 있지 않다", () => {
    expect(shared.cases.length).toBeGreaterThan(0);
  });

  it.each(shared.cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    expect(estimateLoss(c.input)).toEqual(c.expected);
  });
});
