import { describe, expect, it } from "vitest";

import { POLICY_DOCUMENTS, TERMS_VERSION, policyParagraphs, termsVersionLabel } from "@/lib/terms";

describe("동의 창 약관 본문 (SCRUM-173, 기획서 S14)", () => {
  it("이용약관과 개인정보 처리방침을 이 순서로 펼쳐 보게 한다", () => {
    expect(POLICY_DOCUMENTS.map((doc) => doc.title)).toEqual(["이용약관", "개인정보 처리방침"]);
  });

  it("비어 있거나 공백뿐인 문단은 본문으로 치지 않아 준비 중 안내를 보여 준다", () => {
    expect(policyParagraphs([])).toEqual([]);
    expect(policyParagraphs(["", "   ", "\n"])).toEqual([]);
  });

  it("받은 문단은 앞뒤 공백만 지우고 순서대로 보여 준다", () => {
    expect(policyParagraphs([" 제1조 목적 ", "", "제2조 정의"])).toEqual(["제1조 목적", "제2조 정의"]);
  });
});

describe("동의 버전 표시", () => {
  it("확정 전 버전은 초안으로 표시한다", () => {
    expect(termsVersionLabel("draft-2026-11")).toBe("버전 draft-2026-11 · 법률 확인 전 초안");
  });

  it("확정 버전은 버전만 표시한다", () => {
    expect(termsVersionLabel("2027-01")).toBe("버전 2027-01");
  });

  it("기본값은 A34 에 보내는 현재 버전이다", () => {
    expect(termsVersionLabel()).toContain(TERMS_VERSION);
  });
});
