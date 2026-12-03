import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  POLICY_DOCUMENTS,
  PRIVACY_BODY,
  TERMS_BODY,
  TERMS_VERSION,
  policyParagraphs,
  termsVersionLabel,
} from "@/lib/terms";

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

describe("받은 본문 (2026-12-03 초안)", () => {
  it("이용약관은 제1장부터 부칙까지 받은 순서대로 들어 있다", () => {
    const body = policyParagraphs(TERMS_BODY);
    expect(body[0]).toBe("제1장 총칙");
    expect(body[1].startsWith("제1조 (목적)\n")).toBe(true);
    expect(body.at(-1)).toBe("부칙\n이 약관은 [시행일]부터 시행합니다.");
    const articles = body.filter((paragraph) => /^제\d+조 /.test(paragraph));
    expect(articles.map((paragraph) => paragraph.match(/^제(\d+)조/)?.[1])).toEqual(
      Array.from({ length: 22 }, (_, index) => String(index + 1)),
    );
  });

  it("개인정보 처리방침은 제1조부터 부칙까지 받은 순서대로 들어 있다", () => {
    const body = policyParagraphs(PRIVACY_BODY);
    expect(body[0].startsWith("제1조 (목적 및 적용 범위)\n")).toBe(true);
    expect(body.at(-1)).toBe("부칙\n이 개인정보 처리방침은 [시행일]부터 시행합니다.");
    const articles = body.filter((paragraph) => /^제\d+조 /.test(paragraph));
    expect(articles.map((paragraph) => paragraph.match(/^제(\d+)조/)?.[1])).toEqual(
      Array.from({ length: 12 }, (_, index) => String(index + 1)),
    );
    expect(articles).toHaveLength(body.length - 1);
  });

  it("개인정보 처리방침의 [ ] 빈칸은 채우지 않고 그대로 둔다 (법률 검토 전 초안)", () => {
    const text = PRIVACY_BODY.join("\n");
    for (const blank of ["[회사명]", "[7]", "[30]", "[연락처]", "[개인정보 보호책임자 성명 및 직책]", "[시행일]"]) {
      expect(text).toContain(blank);
    }
  });

  it("두 문서 모두 본문이 있어 준비 중 안내가 나오지 않는다", () => {
    for (const doc of POLICY_DOCUMENTS) expect(policyParagraphs(doc.body).length).toBeGreaterThan(0);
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

describe("서버 약관 버전과 맞춤 (A34)", () => {
  it("웹의 TERMS_VERSION 이 서버 terms_versions 의 마지막 값(현재 버전)과 같다", () => {
    const config = readFileSync(resolve(__dirname, "../../../backend/app/config.py"), "utf8");
    const list = config.match(/terms_versions: list\[str\] = \[([^\]]*)\]/)?.[1] ?? "";
    const versions = [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    expect(versions.at(-1)).toBe(TERMS_VERSION);
  });
});
