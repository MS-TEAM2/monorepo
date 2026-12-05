import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ContractLoading } from "@/components/screens/contract-frame";
import { ContractView } from "@/components/screens/contract-view";
import { appliedFromFields } from "@/lib/contract-terms";
import type { ContractDraft } from "@/lib/contract-upload";
import { SAMPLE_DIAGNOSIS_ID } from "@/lib/mock/diagnoses";
import { CATEGORIES, createContractFields, INITIAL_FORM, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import type { CostParams } from "@/lib/mock/startup/types";

const COSTS: CostParams = {
  rentKrw: 2_500_000,
  maintenanceKrw: 300_000,
  rentVatSeparate: false,
  laborKrw: 3_000_000,
  otherFixedKrw: 1_200_000,
  variableCostRatePct: 40,
  expectedSalesKrw: 16_500_000,
  keyMoneyKrw: 30_000_000,
  facilityCostKrw: 45_000_000,
  annualEscalationPct: 5,
  exitMonth: 12,
  remainingObligationMonths: 12,
  penaltyKrw: 5_000_000,
  restorationKrw: 10_000_000,
  penaltyOverlapsRent: false,
};

/** 예시 계약서를 모두 확인해 반영한 결과 화면 */
function renderResult(draft: ContractDraft | null, endDate = "2028-12-31", stage: "upload" | "result" = "result") {
  const [neighborhood] = NEIGHBORHOODS;
  const [category] = CATEGORIES;
  if (!neighborhood || !category) throw new Error("예시 동·업종이 없다");
  const fields = createContractFields().map((field) => ({
    ...field,
    ok: true,
    input: field.key === "end" ? endDate : field.input,
  }));
  return renderToStaticMarkup(
    createElement(ContractView, {
      neighborhood,
      category,
      formState: INITIAL_FORM,
      buildCostParams: () => COSTS,
      contractStage: stage,
      setContractStage: vi.fn(),
      contractFields: fields,
      setContractFields: vi.fn(),
      contractDraft: draft,
      setContractDraft: vi.fn(),
      appliedContract: appliedFromFields(fields),
      setAppliedContract: vi.fn(),
      onGoReport: vi.fn(),
      onGoPolicy: vi.fn(),
      onGoGuide: vi.fn(),
    }),
  ).replaceAll("<!-- -->", "");
}

/** texts 가 html 에 모두 있고 이 순서로 나오는지 본다 */
function expectInOrder(html: string, texts: string[]) {
  const positions = texts.map((text) => html.indexOf(text));
  expect(positions).not.toContain(-1);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
}

/** 비교표에서 `계약 기간` 줄만 잘라 낸다 */
const periodRow = (html: string) => html.slice(html.indexOf(">계약 기간<"), html.indexOf(">중도해지 위약금<"));

const NO_LINK: ContractDraft = { files: [], diagnosisId: null, contractId: null };
const LINKED: ContractDraft = { ...NO_LINK, diagnosisId: SAMPLE_DIAGNOSIS_ID };
const COMPARISON_TEXTS = ["내 입력과 계약서 조건 비교", "손익 전후 변화", "손익분기 매출", "계산 가정"];

describe("계약서 결과 미리보기 (SCRUM-372)", () => {
  it("올리기 단계 제목 옆에 결과 미리보기를 두고, 아래의 예시 계약서 둘러보기 링크는 없다", () => {
    const html = renderResult(NO_LINK, undefined, "upload");
    expect(html).toContain("결과 미리보기");
    expect(html).not.toContain("예시 계약서로 둘러보기");
  });

  it("결과는 미리보기라고 알리고, 조건을 고치러 가지 않고 올리기로 돌아간다", () => {
    const html = renderResult(LINKED);
    expect(html).toContain("미리보기 · 예시 결과예요.");
    expect(html).toContain("계약서 올리기로 돌아가기");
    expect(html).not.toContain("조건 다시 고치기");
    expect(html).not.toContain("올린 파일은 분석되지 않았어요");
  });
});

describe("계약 불러오는 중", () => {
  it("스켈레톤을 보이되 동작 줄이기에서는 멈추고 낭독기에는 한 번만 읽힌다", () => {
    const html = renderToStaticMarkup(createElement(ContractLoading));
    expect(html).toContain('role="status"');
    // 빛이 훑는 애니메이션은 모션 줄이기 설정이 아닐 때만 켠다 (motion-safe)
    expect(html).toContain("motion-safe:after:animate-[skeleton-shimmer");
    expect(html).not.toContain("animate-pulse");
    expect(html.match(/<[^>]*>[^<]*계약을 불러오는 중이에요…/g)).toHaveLength(2);
    expect(html).toContain('aria-hidden="true"');
  });
});

describe("진단 결과 버튼", () => {
  it("진단이 연결된 계약에서만 보인다", () => {
    expect(renderResult(LINKED)).toContain("진단 결과");
    expect(renderResult(NO_LINK)).not.toContain(">진단 결과<");
    expect(renderResult(null)).not.toContain(">진단 결과<");
  });
});

describe("S08 예시 결과 화면", () => {
  it("연결이 없으면 화면의 선택값 대신 연결 없음을 상단에 보여 준다", () => {
    const html = renderResult(NO_LINK);

    expect(html).toContain("진단 연결 없음");
    expect(html).not.toContain("진단 기준</p>");
  });

  it("마이페이지에서 열면 그렇게 알린다", () => {
    expect(renderResult(null)).toContain("마이페이지에서 다시 연 결과예요");
  });

  it("연결한 진단이 있으면 조건 차이 → 손익 → 가정·보증금 안내 순서다", () => {
    const html = renderResult(LINKED);
    const positions = [
      ...COMPARISON_TEXTS,
      "보증금을 돌려받지 못하면 손실이 더 커질 수 있어요",
      "생존확률은 바뀌지 않아요",
      "꼭 확인할 특약",
    ].map((text) => html.indexOf(text));

    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it.each([
    ["진단에 연결되지 않은 계약", NO_LINK, "진단에 연결되지 않은 계약이에요"],
    ["마이페이지에서 다시 연 결과", null, "진단 연결을 확인할 수 없어요"],
  ])("%s은 전후 비교를 숨기고 특약은 보여 준다", (_name, draft, reason) => {
    const html = renderResult(draft);

    expect(html).toContain(reason);
    expect(html).toContain("꼭 확인할 특약");
    for (const hidden of COMPARISON_TEXTS) expect(html).not.toContain(hidden);
  });

  it("조건 비교는 실제 결과 화면과 같은 항목·내 입력·계약서 표이고 화살표가 없다 (SCRUM-313)", () => {
    const html = renderResult(LINKED);
    const table = html.slice(html.indexOf("내 입력과 계약서 조건 비교"), html.indexOf("손익 전후 변화"));

    expect(table).toContain("<table");
    expect(table).not.toContain("lucide-arrow-right");
    expectInOrder(table, [
      ">항목</th>",
      ">내 입력</th>",
      ">계약서</th>",
      ">보증금</th>",
      ">월세</th>",
      ">원상복구비</th>",
    ]);
    expect(table.match(/<th scope="row"/g)).toHaveLength(8);
  });

  it("예시 표는 계약서 칸에 차이 배지를 두고, 같은 값은 강조하지 않는다", () => {
    const row = periodRow(renderResult(LINKED));

    expect(row).toMatch(
      /<td class="[^"]*text-foreground[^"]*">2년<span.*?2028-12-31<\/span><\/span><span[^>]*bg-muted[^>]*>같음<\/span>/,
    );
    expect(periodRow(renderResult(LINKED, "2029-01-15"))).toMatch(
      /<td class="[^"]*text-primary[^"]*">2년 .*?<\/span><span[^>]*bg-warning-soft[^>]*>다름<\/span>/,
    );
  });

  it("계약 기간은 개월 수가 같으면 같음으로 비교한다", () => {
    const row = periodRow(renderResult(LINKED));

    expect(row).toContain(
      '2년<span class="mt-0.5 block text-xs font-normal text-ink-500"><span class="whitespace-nowrap">2027-01-01 ~</span> <span class="whitespace-nowrap">2028-12-31</span></span>',
    );
    expect(row).toContain("같음");
  });

  it.each(["2027-12-31", "2029-01-15"])("종료일이 %s 이면 다름으로 비교한다", (endDate) => {
    expect(periodRow(renderResult(LINKED, endDate))).toContain("다름");
  });
});
