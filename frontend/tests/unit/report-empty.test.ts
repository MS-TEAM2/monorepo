import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { DiagnosisReportEmpty } from "@/components/screens/diagnosis-report-empty";

/** 진단 없이 /report 를 열었을 때 0만원 손익 대신 보이는 빈 상태 (SCRUM-361) */
describe("진단 결과 빈 상태 (SCRUM-361)", () => {
  const html = renderToStaticMarkup(createElement(DiagnosisReportEmpty, { onPickOnMap: vi.fn() }));

  it("진단한 결과가 없다고 알리고 지도에서 시작하게 한다", () => {
    expect(html).toContain("아직 진단한 결과가 없어요");
    expect(html).toContain("상권지도에서 고르기");
  });

  it("0만원 손익이나 기본 위치를 결과처럼 보여 주지 않는다", () => {
    expect(html).not.toContain("0만원");
    expect(html).not.toContain("손익분기");
    expect(html).not.toContain("공덕동");
  });
});
