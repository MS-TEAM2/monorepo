import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ContractFindingList, ContractFindings } from "@/components/screens/contract-findings";
import {
  exampleFindingCard,
  findingCards,
  koreanDate,
  lawSourceHref,
  RULE_TITLES,
  type ContractFinding,
} from "@/lib/contract-findings";
import { sampleContractDetail } from "@/lib/mock/contracts";
import { RISK_CLAUSES } from "@/lib/mock/startup/data";

/** 화면 상태를 확인하는 시험용 값. 실제 특약이나 법령이 아니다 */
const finding = (patch: Partial<ContractFinding> = {}): ContractFinding => ({
  id: "f1",
  rule_id: "R02",
  severity: "high",
  evidence_text: "시험 원문",
  page_no: 2,
  reason: "시험 이유",
  check_points: ["시험 확인 하나", "시험 확인 둘"],
  suggestion: null,
  question: "시험 질문",
  law: null,
  confidence: 0.7,
  ...patch,
});

const LAW: NonNullable<ContractFinding["law"]> = {
  law_name: "시험법",
  article_no: "제1조",
  source_url: "https://example.com/law",
  effective_on: "2026-01-02",
  checked_at: "2026-11-26T15:30:00Z",
};

const render = (findings: ContractFinding[]) =>
  renderToStaticMarkup(createElement(ContractFindings, { findings })).replaceAll("<!-- -->", "");

describe("위험 특약 정리", () => {
  it("중요도가 높은 순서이고 같은 중요도는 서버 순서를 둔다", () => {
    const cards = findingCards([
      finding({ id: "low", severity: "low" }),
      finding({ id: "medium-1", severity: "medium" }),
      finding({ id: "high-1" }),
      finding({ id: "medium-2", severity: "medium" }),
      finding({ id: "high-2" }),
    ]);

    expect(cards.map((card) => card.id)).toEqual(["high-1", "high-2", "medium-1", "medium-2", "low"]);
  });

  it("규칙 이름은 부가세를 함께 알리는 R04 말고는 서버 risk_rules 와 같다", () => {
    const migration = readFileSync(
      resolve(__dirname, "../../../backend/migrations/versions/0007_risk_rules.py"),
      "utf8",
    );
    const seeded = [...migration.matchAll(/\("(R\d\d)", "([^"]+)", "(?:high|medium|low)"\)/g)];

    expect(seeded).toHaveLength(8);
    expect({ ...Object.fromEntries(seeded.map(([, id, title]) => [id, title])), R04: "관리비·부가세 불명확" }).toEqual(
      RULE_TITLES,
    );
  });

  it("빈 수정 제안은 없는 것으로 본다", () => {
    expect(findingCards([finding({ suggestion: "  " })])[0]?.suggestion).toBeNull();
  });

  it("웹 주소만 법령 링크로 만든다", () => {
    expect(lawSourceHref("https://example.com/law")).toBe("https://example.com/law");
    expect(lawSourceHref("http://example.com/law")).toBe("http://example.com/law");
    expect(lawSourceHref("javascript:alert(1)")).toBeNull();
    expect(lawSourceHref("법령 주소 없음")).toBeNull();
  });

  it("대조 시각은 한국 날짜로 쓴다", () => {
    expect(koreanDate("2026-11-26T15:30:00Z")).toBe("2026-11-27");
    expect(koreanDate("알 수 없음")).toBeNull();
  });
});

describe("위험 특약 카드", () => {
  it("원문·이유·확인할 내용·질문과 검토 보조 안내를 보여 준다", () => {
    const html = render([finding()]);

    for (const text of [
      "꼭 확인할 특약 1건",
      "법률 자문이 아닌 검토 보조예요",
      "원상복구 범위",
      "계약서 2쪽",
      "시험 원문",
      "시험 이유",
      "시험 확인 하나",
      "시험 확인 둘",
      "중개사에게 물어볼 질문",
      "시험 질문",
    ]) {
      expect(html).toContain(text);
    }
  });

  it.each([
    ["high", "주의 높음", "lucide-triangle-alert"],
    ["medium", "주의 보통", "lucide-circle-alert"],
    ["low", "주의 낮음", "lucide-info"],
  ] as const)("%s 는 색 말고도 글자와 아이콘으로 구분한다", (severity, label, icon) => {
    const html = render([finding({ severity })]);

    expect(html).toContain(label);
    expect(html).toContain(icon);
  });

  it("법령과 수정 제안이 null 이면 영역 자체가 없다", () => {
    const html = render([finding()]);

    expect(html).not.toContain("관련 법령");
    expect(html).not.toContain("수정 제안");
    expect(html).not.toContain("<a ");
  });

  it("법령과 수정 제안이 오면 보여 준다", () => {
    const html = render([finding({ law: LAW, suggestion: "시험 제안" })]);

    for (const text of ["관련 법령", "시험법 제1조", "시행일 2026-01-02", "원문 대조일 2026-11-27", "시험 제안"]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('href="https://example.com/law"');
  });

  it("웹 주소가 아닌 법령 출처는 링크 없이 이름만 보여 준다", () => {
    const html = render([finding({ law: { ...LAW, source_url: "javascript:alert(1)" } })]);

    expect(html).toContain("시험법 제1조");
    expect(html).not.toContain("<a ");
  });

  it("쪽 번호와 확인할 내용이 없으면 그 줄을 만들지 않는다", () => {
    const html = render([finding({ page_no: null, check_points: [] })]);

    expect(html).not.toContain("쪽</p>");
    expect(html).not.toContain("확인할 내용");
  });

  it("찾은 항목이 없어도 안전하다고 하지 않는다", () => {
    const html = render([]);

    expect(html).toContain("자동 검토에서 찾은 항목이 없어요");
    expect(html).toContain("위험이 없다는 뜻은 아니니");
    expect(html).toContain("법률 자문이 아닌 검토 보조예요");
    expect(html).not.toContain("0건");
  });

  it("같은 규칙이 두 건이면 같은 제목으로 각각 보여 준다", () => {
    const html = render([
      finding({ id: "a", rule_id: "R04", evidence_text: "시험 관리비 원문" }),
      finding({ id: "b", rule_id: "R04", evidence_text: "시험 부가세 원문" }),
    ]);

    expect(html).toContain("꼭 확인할 특약 2건");
    expect(html.match(/관리비·부가세 불명확/g)).toHaveLength(2);
    expect(html).toContain("시험 관리비 원문");
    expect(html).toContain("시험 부가세 원문");
  });

  it("신뢰도는 보여 주지 않는다", () => {
    expect(render([finding({ confidence: 0.7 })])).not.toMatch(/신뢰도|70%|0\.7/);
  });
});

describe("예시 데이터", () => {
  it("올린 계약서 예시는 서버처럼 법령과 수정 제안을 비운다", () => {
    const { findings } = sampleContractDetail();

    expect(findings.map((item) => item.rule_id)).toEqual(["R01", "R02", "R03", "R04"]);
    expect(new Set(findings.map((item) => item.id)).size).toBe(findings.length);
    expect(findings.every((item) => item.law === null && item.suggestion === null)).toBe(true);
  });

  it("예시 계약서의 특약도 같은 카드로 그리고 확인 전 법령 문구는 넣지 않는다", () => {
    const cards = RISK_CLAUSES.map(exampleFindingCard);
    const html = renderToStaticMarkup(createElement(ContractFindingList, { cards }));

    for (const clause of RISK_CLAUSES) {
      expect(html).toContain(clause.title);
      expect(html).toContain(clause.reason);
      expect(html).not.toContain(clause.law);
    }
    expect(html).toContain("주의 보통");
    expect(html).not.toContain("관련 법령");
  });
});
