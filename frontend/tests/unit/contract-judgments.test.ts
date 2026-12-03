import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ContractJudgmentsSection } from "@/components/screens/contract-judgments";
import {
  GENERIC_HEADLINE,
  headlineOf,
  judgmentView,
  RULE_HEADLINES,
  VERDICT_LABELS,
  type ContractJudgments,
  type Judgment,
} from "@/lib/contract-judgments";
import { RULE_TITLES } from "@/lib/contract-findings";
import { sampleContractDetail } from "@/lib/mock/contracts";

/** 화면 상태를 확인하는 시험용 값. 실제 특약이나 법령이 아니다 */
const law = {
  law_name: "시험법",
  article_no: "10의4",
  title: "시험 제목",
  effective_on: "2026-01-01",
  source_url: "https://example.test/law",
};
const item = (patch: Partial<Judgment> = {}): Judgment => ({
  id: "j1",
  page_no: 2,
  evidence_text: "시험 원문",
  verdict: "check",
  rule_id: null,
  severity: null,
  reason: "시험 이유",
  check_points: ["시험 확인"],
  question: "시험 질문?",
  laws: [],
  ...patch,
});
const judgments = (items: Judgment[], status: ContractJudgments["status"] = "ok"): ContractJudgments => ({
  status,
  items,
});
const html = (value: ContractJudgments) =>
  renderToStaticMarkup(createElement(ContractJudgmentsSection, { judgments: value }));

describe("judgmentView", () => {
  it("주의 → 확인 필요 순으로 카드를 만들고 같은 판정은 서버 순서를 둔다", () => {
    const view = judgmentView(
      judgments([
        item({ id: "a", verdict: "check" }),
        item({ id: "b", verdict: "caution", rule_id: "R05", severity: "high" }),
        item({ id: "c", verdict: "check" }),
        item({ id: "d", verdict: "caution", rule_id: "R01", severity: "high" }),
      ]),
    );

    expect(view.cards.map((card) => card.id)).toEqual(["b", "d", "a", "c"]);
    expect(view.cards.map((card) => card.verdict)).toEqual(["caution", "caution", "check", "check"]);
  });

  it("괜찮음은 카드가 아니라 접는 목록으로 모으고 건수를 센다", () => {
    const view = judgmentView(
      judgments([item({ id: "o1", verdict: "ok", reason: "", question: "", check_points: [] }), item({ id: "x" })]),
    );

    expect(view.cards.map((card) => card.id)).toEqual(["x"]);
    expect(view.okItems).toEqual([{ id: "o1", pageNo: 2, evidence: "시험 원문" }]);
    expect(view.counts).toEqual({ caution: 0, check: 1, ok: 1 });
  });

  it("판정이 없으면 모두 0이다", () => {
    expect(judgmentView(judgments([]))).toEqual({ cards: [], okItems: [], counts: { caution: 0, check: 0, ok: 0 } });
  });

  it("카드는 질문 복사가 쓰는 제목·질문을 담고 법령은 판정의 근거로만 넘긴다", () => {
    const [card] = judgmentView(
      judgments([item({ rule_id: "R05", severity: "high", verdict: "caution", laws: [law] })]),
    ).cards;

    expect(card?.title).toBe(RULE_HEADLINES.R05);
    expect(card?.question).toBe("시험 질문?");
    expect(card?.law).toBeNull();
    expect(card?.laws).toEqual([law]);
  });
});

describe("headlineOf", () => {
  it("규칙 번호마다 결론 한 줄이 있고 서버 규칙 8개와 같다", () => {
    expect(Object.keys(RULE_HEADLINES).sort()).toEqual(Object.keys(RULE_TITLES).sort());
  });

  it("규칙이 없거나 모르는 번호면 일반 문구다", () => {
    expect(headlineOf({ rule_id: null })).toBe(GENERIC_HEADLINE);
    expect(headlineOf({ rule_id: "R99" })).toBe(GENERIC_HEADLINE);
  });

  it("위법이나 무효라고 단정하는 말을 쓰지 않는다 (R9)", () => {
    for (const text of [...Object.values(RULE_HEADLINES), GENERIC_HEADLINE]) {
      for (const word of ["위법", "불법", "무효"]) expect(text).not.toContain(word);
    }
  });
});

describe("ContractJudgmentsSection", () => {
  it("맨 위에 건수 요약이 글자로 있고 법령명은 제목에 없다", () => {
    const markup = html(
      judgments([
        item({ id: "a", verdict: "caution", rule_id: "R05", severity: "high", laws: [law] }),
        item({ id: "b", verdict: "ok", reason: "", question: "", check_points: [] }),
      ]),
    );

    expect(markup).toContain(`${VERDICT_LABELS.caution} 1`);
    expect(markup).toContain(`${VERDICT_LABELS.check} 0`);
    expect(markup).toContain(`${VERDICT_LABELS.ok} 1`);
    expect(markup).toContain(RULE_HEADLINES.R05);
    expect(markup).not.toMatch(/<h3[^>]*>[^<]*시험법/);
  });

  it("카드는 내 계약서 원문, 왜 중요한지, 질문, 접은 근거 법령 순서다", () => {
    const markup = html(judgments([item({ rule_id: "R05", severity: "high", verdict: "caution", laws: [law] })]));
    const order = ["내 계약서에는", "왜 중요해요?", "계약 전에 이렇게 물어보세요", "확인할 내용과 근거 법령 보기"].map(
      (text) => markup.indexOf(text),
    );

    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(markup).toContain("<details");
  });

  it("법령이 없는 카드는 확인할 내용만 접어 보여 준다", () => {
    const markup = html(judgments([item()]));

    expect(markup).toContain("확인할 내용 보기");
    expect(markup).not.toContain("근거 법령");
  });

  it("확인할 특약이 없으면 안내하고 괜찮음 목록만 접어 둔다", () => {
    const markup = html(judgments([item({ verdict: "ok", reason: "", question: "", check_points: [] })]));

    expect(markup).toContain("확인이 필요한 특약은 찾지 못했어요");
    expect(markup).toContain("이상 없어 보이는 특약 1건 보기");
    expect(markup).toContain("문제가 없다는 보증은 아니에요");
  });

  it("법령 근거를 붙이지 못했으면(failed) 알린다", () => {
    expect(html(judgments([item({ verdict: "caution", rule_id: "R02", severity: "high" })], "failed"))).toContain(
      "근거 법령을 붙이지 못했어요",
    );
  });

  it("예시 응답으로 그려지고 고지는 한 번만 나온다", () => {
    const sample = sampleContractDetail().judgments;
    expect(sample).not.toBeNull();
    const markup = html(sample as ContractJudgments);

    expect(markup).toContain("특약 검토 결과");
    expect(markup.match(/법률 자문이 아닌 검토 보조예요/g)).toHaveLength(1);
  });
});
