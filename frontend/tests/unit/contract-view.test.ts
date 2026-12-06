import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ContractLoading } from "@/components/screens/contract-frame";
import { ContractView } from "@/components/screens/contract-view";
import { appliedFromFields } from "@/lib/contract-terms";
import type { ContractDraft } from "@/lib/contract-upload";
import { SAMPLE_DIAGNOSIS_ID } from "@/lib/mock/diagnoses";
import { createContractFields } from "@/lib/mock/startup/data";

/** 예시 계약서를 모두 확인해 반영한 결과 화면 */
function renderResult(draft: ContractDraft | null, endDate = "2028-12-31", stage: "upload" | "result" = "result") {
  const fields = createContractFields().map((field) => ({
    ...field,
    ok: true,
    input: field.key === "end" ? endDate : field.input,
  }));
  return renderToStaticMarkup(
    createElement(ContractView, {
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

const NO_LINK: ContractDraft = { files: [], diagnosisId: null, contractId: null };
const LINKED: ContractDraft = { ...NO_LINK, diagnosisId: SAMPLE_DIAGNOSIS_ID };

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

describe("S08 결과 미리보기 화면", () => {
  /** 실제 결과 화면(contract-server-result)과 같은 순서 */
  const RESULT_ORDER = [
    "예시 진단",
    "내 진단 입력과 계약서 조건의 차이",
    "손익 전후 변화",
    "손익분기 매출",
    "계산 가정",
    "보증금을 돌려받지 못하면 손실이 더 커질 수 있어요",
    "생존확률은 바뀌지 않아요",
    "종료 조건 바꿔 다시 계산",
    "꼭 확인할 조항",
  ];

  it.each([
    ["진단을 연결한 미리보기", LINKED],
    ["진단을 연결하지 않은 미리보기", NO_LINK],
    ["마이페이지에서 연 결과", null],
  ])("%s도 실제 결과 화면과 같은 순서로 모두 보여 준다", (_name, draft) => {
    const html = renderResult(draft);
    const positions = RESULT_ORDER.map((text) => html.indexOf(text));

    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(html).toContain("예시 진단에 예시 계약서 조건을 반영한 결과예요");
    expect(html).not.toContain("전후 비교를 보여 주지 않아요");
  });

  it("종료 조건 카드는 보여 주기만 하고 누를 수 없다", () => {
    const html = renderResult(LINKED);
    const exit = html.slice(html.indexOf("미리보기에서는 종료 조건을 바꿀 수 없어요"), html.indexOf("꼭 확인할 조항"));

    expect(exit).toContain("inert");
    expect(exit).toContain('aria-hidden="true"');
    expect(exit).toMatch(/<fieldset[^>]*disabled/);
    expect(exit).toContain("다시 계산하기");
  });

  it("조건 차이 표에 예시 계약서의 보증금·월세가 들어간다", () => {
    const html = renderResult(LINKED);
    const table = html.slice(html.indexOf("내 진단 입력과 계약서 조건의 차이"), html.indexOf("손익 전후 변화"));

    expect(table).toContain("<table");
    expect(table).toContain("보증금");
    expect(table).toContain("5,000만원");
    expect(table).toContain("300만원");
  });
});
