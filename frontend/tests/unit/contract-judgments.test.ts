import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ContractJudgmentsSection } from "@/components/screens/contract-judgments";
import {
  GENERIC_HEADLINE,
  headlineOf,
  judgmentView,
  plainLaws,
  splitEvidence,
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
  plain: "시험 쉬운 설명",
};
const item = (patch: Partial<Judgment> = {}): Judgment => ({
  id: "j1",
  page_no: 2,
  evidence_text: "시험 원문",
  verdict: "check",
  phrase: null,
  rule_id: null,
  severity: null,
  reason: "시험 이유",
  check_points: ["시험 확인"],
  question: "시험 질문?",
  laws: [],
  source: "ocr",
  ...patch,
});
const judgments = (items: Judgment[], status: ContractJudgments["status"] = "ok"): ContractJudgments => ({
  status,
  items,
});
const html = (value: ContractJudgments) =>
  renderToStaticMarkup(
    createElement(ContractJudgmentsSection, { contractId: "c1", judgments: value, onChange: () => undefined }),
  );

describe("직접 추가한 특약의 제목 (SCRUM-381)", () => {
  it("법령과 비교하지 않았다는 제목을 쓴다", () => {
    expect(headlineOf({ rule_id: null, source: "user" })).toBe("직접 추가한 특약이에요");
    expect(headlineOf({ rule_id: null, source: "ocr" })).toBe(GENERIC_HEADLINE);
  });
});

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

  it("괜찮음은 카드도 목록도 만들지 않고 건수만 센다", () => {
    const view = judgmentView(
      judgments([item({ id: "o1", verdict: "ok", reason: "", question: "", check_points: [] }), item({ id: "x" })]),
    );

    expect(view.cards.map((card) => card.id)).toEqual(["x"]);
    expect(view).not.toHaveProperty("okItems");
    expect(view.counts).toEqual({ caution: 0, check: 1, ok: 1 });
  });

  it("판정이 없으면 모두 0이다", () => {
    expect(judgmentView(judgments([]))).toEqual({ cards: [], counts: { caution: 0, check: 0, ok: 0 } });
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
    expect(headlineOf({ rule_id: null, source: "ocr" })).toBe(GENERIC_HEADLINE);
    expect(headlineOf({ rule_id: "R99", source: "ocr" })).toBe(GENERIC_HEADLINE);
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
    expect(markup).toContain("확인한 특약 2건 중");
    expect(markup).not.toContain(`${VERDICT_LABELS.ok} 1`);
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

  it("확인할 특약이 없으면 안전을 보장하지 않는다는 안내만 보여 주고 괜찮음 목록은 없다", () => {
    const markup = html(judgments([item({ verdict: "ok", reason: "", question: "", check_points: [] })]));

    expect(markup).toContain("확인한 범위에서 짚을 만한 특약이 없어요");
    expect(markup).toContain("안전을 보장하지 않으니");
    expect(markup).not.toContain("이상 없어 보이는 특약");
    expect(markup).not.toContain("시험 원문");
  });

  it("요약은 확인한 특약 전체 건수와 주의·확인 필요 건수만 보여 준다", () => {
    const markup = html(
      judgments([
        item({ id: "a", verdict: "caution", rule_id: "R02", severity: "high" }),
        item({ id: "b" }),
        item({ id: "c", verdict: "ok", reason: "", question: "", check_points: [] }),
        item({ id: "d", verdict: "ok", reason: "", question: "", check_points: [] }),
      ]),
    );

    expect(markup).toContain("확인한 특약 4건 중");
    expect(markup).toContain(`${VERDICT_LABELS.caution} 1`);
    expect(markup).toContain(`${VERDICT_LABELS.check} 1`);
    expect(markup).not.toContain("괜찮음");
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

describe("핵심 구절 강조", () => {
  it("원문 안에 그대로 있는 구절만 쓰고 앞·구절·뒤로 나눈다", () => {
    expect(splitEvidence("임차인은 동의 없이 바꿀 수 없다", "동의 없이")).toEqual({
      before: "임차인은 ",
      match: "동의 없이",
      after: " 바꿀 수 없다",
    });
  });

  it("구절이 없거나 원문에 없으면 강조하지 않는다", () => {
    expect(splitEvidence("임차인은 동의 없이 바꿀 수 없다", null)).toBeNull();
    expect(splitEvidence("임차인은 동의 없이 바꿀 수 없다", "")).toBeNull();
    expect(splitEvidence("임차인은 동의 없이 바꿀 수 없다", "동의없이")).toBeNull();
  });

  it("카드는 원문에서 찾을 수 없는 구절을 가져오지 않는다", () => {
    const [found, missing] = judgmentView(
      judgments([
        item({ id: "a", evidence_text: "임차인은 동의 없이 바꿀 수 없다", phrase: "동의 없이" }),
        item({ id: "b", evidence_text: "임차인은 동의 없이 바꿀 수 없다", phrase: "다른 글" }),
      ]),
    ).cards;

    expect(found?.phrase).toBe("동의 없이");
    expect(missing?.phrase).toBeNull();
  });

  it("화면은 구절을 형광펜(marker) 표시로 감싸고 구절이 없으면 원문 그대로 둔다", () => {
    const withPhrase = html(
      judgments([item({ evidence_text: "임차인은 동의 없이 바꿀 수 없다", phrase: "동의 없이" })]),
    );
    const without = html(judgments([item({ evidence_text: "임차인은 동의 없이 바꿀 수 없다" })]));

    expect(withPhrase).toMatch(/<mark[^>]*class="marker[^"]*"[^>]*>동의 없이<\/mark>/);
    expect(withPhrase).not.toMatch(/<mark[^>]*font-bold/); // 굵게 하지 않는다
    expect(without).not.toContain("<mark");
    expect(without).toContain("임차인은 동의 없이 바꿀 수 없다");
  });
});

describe("법은 이렇게 정해요", () => {
  it("쉬운 설명이 있는 조문만 모으고 같은 설명은 한 번만 보여 준다", () => {
    const rows = plainLaws([
      law,
      { ...law, article_no: "10" },
      { ...law, article_no: "11", plain: null },
      { ...law, article_no: "12", plain: "다른 설명" },
    ]);

    expect(rows).toEqual([
      { text: "시험 쉬운 설명", source: "시험법 제10조의4" },
      { text: "다른 설명", source: "시험법 제12조" },
    ]);
  });

  it("카드에 쉬운 설명이 있으면 원문 다음에 보여 주고 없으면 줄을 만들지 않는다", () => {
    const withPlain = html(judgments([item({ laws: [law] })]));
    const withoutPlain = html(judgments([item({ laws: [{ ...law, plain: null }] })]));

    expect(withPlain).toContain("법은 이렇게 정해요");
    expect(withPlain.indexOf("내 계약서에는")).toBeLessThan(withPlain.indexOf("법은 이렇게 정해요"));
    expect(withPlain.indexOf("법은 이렇게 정해요")).toBeLessThan(withPlain.indexOf("왜 중요해요?"));
    expect(withoutPlain).not.toContain("법은 이렇게 정해요");
  });
});
