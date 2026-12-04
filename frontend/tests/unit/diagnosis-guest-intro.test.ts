import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/auth/login-required", () => ({
  useRequireLogin: () => ({ navigate: vi.fn(), prompt: vi.fn(), openLogin: vi.fn() }),
}));

import { DiagnosisGuestIntro } from "@/components/screens/diagnosis-guest-intro";

describe("창업 진단 로그아웃 안내 화면 (SCRUM-352)", () => {
  const html = renderToStaticMarkup(createElement(DiagnosisGuestIntro, { onPreview: () => {} }));

  it("로그인 안내와 결과 미리보기 안내를 함께 보여 준다", () => {
    expect(html).toContain("로그인하면 내 자리와 비용으로 진단할 수 있어요");
    expect(html).toContain("로그인하기");
    expect(html).toContain("진단하면 이런 결과를 받아요");
    expect(html).toContain("결과 페이지 미리보기");
  });

  it("예시 결과를 바로 펼치지 않고 입력 폼도 그리지 않는다", () => {
    expect(html).not.toContain("초기 비용");
    expect(html).not.toContain("로그인하고 내 값으로 진단하기");
  });
});
