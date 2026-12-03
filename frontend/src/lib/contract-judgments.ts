/**
 * S08 특약별 판정(A16 `judgments`)을 화면에 그리기 위한 순수 로직 (SCRUM-268).
 * 이유·확인할 내용·질문·법령은 서버가 준 값만 보여 주고 화면에서 만들지 않는다.
 * 화면이 정하는 것은 규칙별 결론 한 줄(제목)뿐이다. 서버 규칙 이름(`RULE_TITLES`)처럼 규칙 번호로 고른다.
 */

import type { ContractDetail } from "@/lib/api/contracts";
import { articleLabel, type FindingCard } from "@/lib/contract-findings";

export type ContractJudgments = NonNullable<ContractDetail["judgments"]>;
export type Judgment = ContractJudgments["items"][number];
export type JudgmentVerdict = Judgment["verdict"];
export type JudgmentLaw = Judgment["laws"][number];

/** 판정 이름. 색만으로 구분하지 않도록 화면은 이 글자와 아이콘을 함께 쓴다 */
export const VERDICT_LABELS: Record<JudgmentVerdict, string> = {
  caution: "주의",
  check: "확인 필요",
  ok: "괜찮음",
};

/**
 * 규칙별 결론 한 줄. 사용자가 체감할 결과로 쓰고 위법·무효 같은 단정은 쓰지 않는다 (R9).
 * 규칙 번호는 서버 `risk_rules` 와 같다.
 */
export const RULE_HEADLINES: Record<string, string> = {
  R01: "중간에 계약을 끝내기 어렵거나 비용이 클 수 있어요",
  R02: "나갈 때 원상복구 비용이 커질 수 있어요",
  R03: "월세가 예상보다 오를 수 있어요",
  R04: "관리비·부가세로 내는 돈이 달라질 수 있어요",
  R05: "나갈 때 권리금을 못 받을 수 있어요",
  R06: "원하는 기간만큼 영업하지 못할 수 있어요",
  R07: "건물·설비 수리비를 내가 떠안을 수 있어요",
  R08: "원하는 영업을 못 하거나 인허가 부담이 남을 수 있어요",
};

/** 규칙이 찾지 못했지만 법령과 비교해 확인이 필요한 특약의 제목 */
export const GENERIC_HEADLINE = "법과 비교해 확인이 필요해요";

export function headlineOf(judgment: Pick<Judgment, "rule_id">): string {
  return (judgment.rule_id && RULE_HEADLINES[judgment.rule_id]) || GENERIC_HEADLINE;
}

/** 확인이 필요한 특약 카드. 질문 복사가 쓰는 `FindingCard` 형식을 그대로 따른다 */
export type JudgmentCard = FindingCard & {
  verdict: Exclude<JudgmentVerdict, "ok">;
  /** 원문에서 문제가 되는 구절. 원문 안에 그대로 있을 때만 값이 있다 */
  phrase: string | null;
  laws: readonly JudgmentLaw[];
};

/** 괜찮음으로 본 특약. 접어서 보여 주는 목록용 */
export type OkItem = { id: string; pageNo: number; evidence: string };

export type JudgmentView = {
  cards: JudgmentCard[];
  okItems: OkItem[];
  counts: Record<JudgmentVerdict, number>;
};

const VERDICT_ORDER: Record<JudgmentVerdict, number> = { caution: 0, check: 1, ok: 2 };

/**
 * 주의 → 확인 필요 순으로 카드를 만들고, 괜찮음은 따로 모은다.
 * 같은 판정 안에서는 서버가 준 순서(쪽 → 줄)를 둔다.
 */
export function judgmentView(judgments: ContractJudgments): JudgmentView {
  const counts: Record<JudgmentVerdict, number> = { caution: 0, check: 0, ok: 0 };
  for (const item of judgments.items) counts[item.verdict] += 1;
  const flagged = judgments.items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.verdict !== "ok")
    .sort((a, b) => VERDICT_ORDER[a.item.verdict] - VERDICT_ORDER[b.item.verdict] || a.index - b.index);
  return {
    cards: flagged.map(({ item }) => ({
      id: item.id,
      title: headlineOf(item),
      // 질문 복사 형식(`FindingCard`)을 따르기 위한 값이다. 화면의 배지는 verdict 로 정한다
      severity: item.verdict === "caution" ? "high" : "medium",
      pageNo: item.page_no,
      evidence: item.evidence_text,
      reason: item.reason,
      checkPoints: item.check_points,
      question: item.question,
      suggestion: null,
      law: null,
      verdict: item.verdict === "caution" ? "caution" : "check",
      phrase: usablePhrase(item.evidence_text, item.phrase),
      laws: item.laws,
    })),
    okItems: judgments.items
      .filter((item) => item.verdict === "ok")
      .map((item) => ({ id: item.id, pageNo: item.page_no, evidence: item.evidence_text })),
    counts,
  };
}

/** 서버가 준 구절을 원문에서 찾을 수 있을 때만 쓴다. 찾지 못하면 강조하지 않고 원문 전체를 보여 준다 */
function usablePhrase(evidence: string, phrase: string | null): string | null {
  const text = phrase?.trim() ?? "";
  return text !== "" && evidence.includes(text) ? text : null;
}

/** 원문을 구절 앞·구절·구절 뒤로 나눈다. 구절이 없거나 원문에 없으면 null */
export function splitEvidence(
  evidence: string,
  phrase: string | null,
): { before: string; match: string; after: string } | null {
  const text = usablePhrase(evidence, phrase);
  if (text === null) return null;
  const index = evidence.indexOf(text);
  return { before: evidence.slice(0, index), match: text, after: evidence.slice(index + text.length) };
}

/** "법은 이렇게 정해요"에 보여 줄 쉬운 설명. 설명이 있는 조문만, 같은 설명은 한 번만 */
export function plainLaws(laws: readonly JudgmentLaw[]): { text: string; source: string }[] {
  const seen = new Set<string>();
  const result: { text: string; source: string }[] = [];
  for (const law of laws) {
    const text = law.plain?.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push({ text, source: `${law.law_name} ${articleLabel(law.article_no)}` });
  }
  return result;
}
