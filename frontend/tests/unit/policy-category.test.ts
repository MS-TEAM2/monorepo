import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PolicyCard, PolicyRow } from "@/components/screens/policy-screen";
import { POLICIES, POLICY_CATEGORIES } from "@/lib/mock/startup/data";
import { POLICY_TYPE_TONE, type PolicyType, policyTypeTone } from "@/lib/policy-category";

const TYPES = POLICY_CATEGORIES.filter((c): c is PolicyType => c !== "전체");

describe("지원정책 유형 뱃지 색", () => {
  it("필터의 모든 유형(전체 제외)에 색이 있다", () => {
    expect(Object.keys(POLICY_TYPE_TONE).sort()).toEqual([...TYPES].sort());
  });

  it("유형마다 서로 다른 색을 쓴다", () => {
    const tones = TYPES.map(policyTypeTone);
    expect(new Set(tones).size).toBe(TYPES.length);
  });

  it("globals.css 의 --policy-* 토큰 클래스만 쓴다", () => {
    for (const tone of TYPES.map(policyTypeTone)) {
      for (const cls of tone.split(" ")) {
        expect(cls).toMatch(/^(border|bg|text)-policy-(fund|guarantee|edu|consult)(-soft|-line)?$/);
      }
    }
  });
});

describe("지원정책 카드·한 줄 뱃지", () => {
  it.each(TYPES)("%s 정책 카드에 유형 색과 아이콘이 붙는다", (type) => {
    const policy = POLICIES.find((p) => p.cat === type);
    expect(policy).toBeDefined();
    if (!policy) return;
    for (const component of [PolicyCard, PolicyRow]) {
      const html = renderToStaticMarkup(createElement(component, { policy }));
      expect(html).toContain(policyTypeTone(type).split(" ")[1]);
      expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
      expect(html).toContain(`>${type}</span>`);
    }
  });
});
