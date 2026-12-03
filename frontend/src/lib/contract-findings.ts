/**
 * S08 위험 특약(A16 `findings`)을 화면에 그리기 위한 순수 로직 (SCRUM-148).
 * 이유·확인할 내용·질문·법령·수정 제안은 서버가 준 값만 보여 주고 화면에서 만들지 않는다.
 */

import type { ContractDetail } from "@/lib/api/contracts";
import type { RiskClause } from "@/lib/mock/startup/types";

export type ContractFinding = ContractDetail["findings"][number];
export type ContractLawCheck = NonNullable<ContractDetail["law_check"]>;
export type AdditionalCheck = ContractLawCheck["items"][number];
export type LawCitation = AdditionalCheck["laws"][number];
export type FindingSeverity = ContractFinding["severity"];

/**
 * A16 에는 규칙 이름이 없어 서버 `risk_rules.title`(마이그레이션 0007)과 같게 둔다.
 * R04 만 다르다. 서버는 월세의 부가세 불명도 R04 로 보내므로 "관리비"로 시작하는 서버 이름 대신
 * 부가세를 함께 알리는 이름을 쓴다 (Notion 기획서 8장 "관리비 항목·부가세 불명확").
 */
export const RULE_TITLES: Record<ContractFinding["rule_id"], string> = {
  R01: "중도해지 불가·위약금",
  R02: "원상복구 범위",
  R03: "월세 인상",
  R04: "관리비·부가세 불명확",
  R05: "권리금 회수 제한",
  R06: "계약갱신 요구 제한",
  R07: "수선비 전가·수선 책임 면제",
  R08: "업종·시설 제한·인허가 책임",
};

export const SEVERITY_LABELS: Record<FindingSeverity, string> = {
  high: "주의 높음",
  medium: "주의 보통",
  low: "주의 낮음",
};

const SEVERITY_ORDER: Record<FindingSeverity, number> = { high: 0, medium: 1, low: 2 };

/** 특약 카드 한 장의 내용. 올린 계약서와 예시 계약서가 같은 카드를 쓴다 */
export type FindingCard = {
  id: string;
  title: string;
  severity: FindingSeverity;
  pageNo: number | null;
  evidence: string;
  reason: string;
  checkPoints: readonly string[];
  question: string;
  suggestion: string | null;
  law: ContractFinding["law"];
};

/** 중요도가 높은 순서. 같은 중요도는 서버가 준 순서(쪽 → 규칙)를 둔다 */
export function findingCards(findings: readonly ContractFinding[]): FindingCard[] {
  return [...findings]
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
    .map((finding) => ({
      id: finding.id,
      title: RULE_TITLES[finding.rule_id],
      severity: finding.severity,
      pageNo: finding.page_no,
      evidence: finding.evidence_text,
      reason: finding.reason,
      checkPoints: finding.check_points,
      question: finding.question,
      suggestion: finding.suggestion?.trim() || null,
      law: finding.law,
    }));
}

/** 예시 계약서의 특약. 법령 문구는 원문을 대조한 조문이 아니라서 넘기지 않는다 */
export function exampleFindingCard(clause: RiskClause): FindingCard {
  return {
    id: clause.id,
    title: clause.title,
    severity: clause.severity === "high" ? "high" : "medium",
    pageNo: null,
    evidence: clause.source,
    reason: clause.reason,
    checkPoints: [clause.checkPoint],
    question: clause.question,
    suggestion: null,
    law: null,
  };
}

/** 추가 확인 항목 카드. R01–R08 밖이라 규칙 이름과 중요도가 없다 (SCRUM-267) */
export type AdditionalCheckCard = {
  id: string;
  pageNo: number;
  evidence: string;
  reason: string;
  checkPoints: readonly string[];
  question: string;
  laws: readonly LawCitation[];
};

/** 서버가 준 순서(쪽 → 줄)를 그대로 둔다 */
export function additionalCheckCards(items: readonly AdditionalCheck[]): AdditionalCheckCard[] {
  return items.map((item) => ({
    id: item.id,
    pageNo: item.page_no,
    evidence: item.evidence_text,
    reason: item.reason,
    checkPoints: item.check_points,
    question: item.question,
    laws: item.laws,
  }));
}

/** 조문 번호 표기. `10` → `제10조`, `19의2` → `제19조의2`. 형식이 다르면 받은 값을 그대로 쓴다 */
export function articleLabel(articleNo: string): string {
  const match = /^(\d+)(?:의(\d+))?$/.exec(articleNo.trim());
  if (!match) return articleNo;
  const [, main, branch] = match;
  return `제${main}조${branch ? `의${branch}` : ""}`;
}

/** 법령 원문 링크. 웹 주소가 아니면 링크를 만들지 않는다 */
export function lawSourceHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 시각을 한국 날짜(YYYY-MM-DD)로. 읽을 수 없으면 null */
export function koreanDate(dateTime: string): string | null {
  const time = Date.parse(dateTime);
  return Number.isNaN(time) ? null : new Date(time + KST_OFFSET_MS).toISOString().slice(0, 10);
}
