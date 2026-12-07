import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: vi.fn(), push: vi.fn() }),
  usePathname: () => "/",
}));

import { backAriaLabel, PageBackButton } from "@/components/layout/page-back-button";
import { PageShell } from "@/components/screens/page-shell";
import { PushSettingsCard } from "@/components/screens/push-settings";

describe("설정 화면 푸시 알림 (SCRUM-381)", () => {
  it("iPhone 앱이 아니면 스위치를 잠그고 이유를 알리며, 1시간마다 문구는 없다", () => {
    const html = renderToStaticMarkup(<PushSettingsCard />);
    expect(html).toContain("푸시 알림");
    expect(html).toContain("iPhone 앱에서 켜고 끌 수 있어요");
    expect(html).toMatch(/<button[^>]*role="switch"[^>]*disabled/);
    expect(html).not.toContain("1시간마다");
  });
});

describe("하위 화면 뒤로 가기 버튼 (SCRUM-381)", () => {
  it("버튼 이름에 맞춰 돌아가기 안내를 읽는다", () => {
    expect(backAriaLabel("이전")).toBe("이전 화면으로 돌아가기");
    expect(backAriaLabel("처음으로")).toBe("처음으로 돌아가기");
    expect(backAriaLabel("마이페이지")).toBe("마이페이지(으)로 돌아가기");
  });

  it("이전 화면으로 돌아가는 버튼을 그린다", () => {
    const html = renderToStaticMarkup(<PageBackButton fallbackHref="/contract" />);
    expect(html).toContain('aria-label="이전 화면으로 돌아가기"');
    expect(html).toContain("이전");
  });

  it("PageShell 은 back 을 주면 맨 위에 버튼을 두고, 안 주면 두지 않는다", () => {
    const withBack = renderToStaticMarkup(
      <PageShell back={{ fallbackHref: "/diagnose" }}>
        <p>본문</p>
      </PageShell>,
    );
    expect(withBack.indexOf("이전 화면으로 돌아가기")).toBeGreaterThan(-1);
    expect(withBack.indexOf("이전 화면으로 돌아가기")).toBeLessThan(withBack.indexOf("본문"));
    const without = renderToStaticMarkup(
      <PageShell>
        <p>본문</p>
      </PageShell>,
    );
    expect(without).not.toContain("이전 화면으로 돌아가기");
  });
});
