import type { Policy } from "@/lib/mock/startup/types";

/** 뱃지로 보여 주는 지원정책 유형 ("전체"는 필터에만 있다) */
export type PolicyType = Policy["cat"];

/**
 * 지원정책 유형별 뱃지 색 (SCRUM-255).
 * 배경·글자·테두리는 globals.css 의 --policy-* 토큰 한 쌍을 쓴다.
 * Tailwind 가 클래스를 찾을 수 있게 문자열을 통째로 적는다.
 */
export const POLICY_TYPE_TONE: Record<PolicyType, string> = {
  자금: "border-policy-fund-line bg-policy-fund-soft text-policy-fund",
  보증: "border-policy-guarantee-line bg-policy-guarantee-soft text-policy-guarantee",
  교육: "border-policy-edu-line bg-policy-edu-soft text-policy-edu",
  컨설팅: "border-policy-consult-line bg-policy-consult-soft text-policy-consult",
};

/** 유형에 맞는 뱃지 색 클래스 */
export function policyTypeTone(type: PolicyType): string {
  return POLICY_TYPE_TONE[type];
}
