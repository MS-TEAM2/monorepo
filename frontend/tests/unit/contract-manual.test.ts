import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ManualContractNotice } from "@/components/screens/contract-findings";

// 직접 입력(A41) 화면은 닫았다(SCRUM-372). 이미 직접 입력으로 만든 계약은 남아 있어 그 계약의 안내만 확인한다
describe("source: manual 화면", () => {
  it("특약을 분석하지 않았다고 알린다. 위험 특약이 없다고 쓰지 않는다", () => {
    const html = renderToStaticMarkup(createElement(ManualContractNotice));
    expect(html).toContain("특약은 분석하지 않았어요");
    expect(html).toContain("위험 특약이 없다는 뜻이 아니니");
    expect(html).not.toContain("자동 검토에서 찾은 항목이 없어요");
  });
});
