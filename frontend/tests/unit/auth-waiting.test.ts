import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ value: "/report" }));
const session = vi.hoisted(() => ({ value: "logged_out" as "logged_in" | "logged_out" }));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.value,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/use-session", () => ({ useSessionStatus: () => session.value, useSessionVersion: () => 0 }));

import { AuthCallbackView } from "@/components/auth/auth-callback-view";
import { AuthGuard } from "@/components/auth/auth-guard";
import { ConsentGate } from "@/components/auth/consent-gate";

const CHILD = createElement("p", null, "보호 화면 내용");

/** 세 대기 화면이 같은 모양(생각하는 마스코트가 깡충 뛰고 0.3초 뒤에 나타나는 상태 영역)인지 본다 (SCRUM-322) */
function expectWaitingScreen(html: string, message: string) {
  expect(html).toContain('role="status"');
  expect(html).toContain("data-loader-delay");
  expect(html).toContain('data-mascot-animated="hop"');
  // 생각하는 얼굴의 동그란 입
  expect(html).toContain('cy="85" r="3.5"');
  expect(html).toContain(message);
  expect(html).not.toContain("보호 화면 내용");
}

describe("인증 대기 화면 (SCRUM-322)", () => {
  it("로그인 처리 화면", () => {
    expectWaitingScreen(renderToStaticMarkup(createElement(AuthCallbackView)), "로그인하는 중이에요…");
  });

  it("보호 화면에서 로그인 상태를 확인하는 동안", () => {
    pathname.value = "/report";
    session.value = "logged_out";
    expectWaitingScreen(
      renderToStaticMarkup(createElement(AuthGuard, null, CHILD)),
      "로그인 상태를 확인하는 중이에요…",
    );
  });

  it("공개 화면은 기다리지 않고 바로 그린다", () => {
    pathname.value = "/explore";
    session.value = "logged_out";
    const html = renderToStaticMarkup(createElement(AuthGuard, null, CHILD));
    expect(html).toContain("보호 화면 내용");
    expect(html).not.toContain('role="status"');
  });

  it("로그인했지만 약관 동의 여부를 아직 모르면 보호 화면 대신 기다린다", () => {
    pathname.value = "/report";
    session.value = "logged_in";
    expectWaitingScreen(
      renderToStaticMarkup(createElement(ConsentGate, null, CHILD)),
      "약관 동의 여부를 확인하는 중이에요…",
    );
  });
});
