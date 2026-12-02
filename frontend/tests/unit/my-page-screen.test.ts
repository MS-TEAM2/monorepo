import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/saved",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/use-session", () => ({ useSessionStatus: () => "logged_in" }));

import { MyReportScreen } from "@/components/screens/my-report-screen";
import { StartupProvider } from "@/components/screens/startup-provider";

describe("마이페이지 화면", () => {
  const markup = () => renderToStaticMarkup(createElement(StartupProvider, null, createElement(MyReportScreen)));

  it("프로필·진단·계약서 목록을 위에, 개인정보 처리·계정을 아래에 둔다", () => {
    const html = markup();
    const order = ['id="my-profile"', 'id="my-diagnoses"', 'id="my-contracts"', 'id="privacy"', 'id="account"'].map(
      (id) => html.indexOf(id),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("데이터 출처나 한계는 보여 주지 않고 예시 기록에는 표시를 붙인다", () => {
    const html = markup();
    expect(html).toContain("마이페이지");
    expect(html).not.toContain("분석기록");
    expect(html).not.toContain("MY 리포트");
    expect(html).toContain("예시 데이터");
    expect(html).not.toContain("데이터 출처");
  });
});
