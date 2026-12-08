import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/saved",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/use-session", () => ({ useSessionStatus: () => "logged_in", useSessionVersion: () => 0 }));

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

  it("데이터 출처나 한계는 보여 주지 않고, 목록 제목 옆에는 예시 표시를 붙이지 않는다 (SCRUM-353)", () => {
    const html = markup();
    expect(html).toContain("마이페이지");
    expect(html).not.toContain("분석기록");
    expect(html).not.toContain("MY 리포트");
    // 예시 표시는 예시 기록 카드에만 붙는다. 기록을 받기 전(첫 화면)에는 어디에도 없다
    expect(html).not.toContain("예시 데이터");
    expect(html).not.toContain("데이터 출처");
  });

  it("설정 메뉴는 앱(웹뷰)에서만 보이도록 app: 변형으로 숨긴다 (SCRUM-386)", () => {
    const html = markup();
    const item = html.match(/<li class="([^"]*)"><a [^>]*href="\/saved\/settings"/);
    expect(item).not.toBeNull();
    // 기본은 숨기고(hidden) 앱일 때만(app:block) 보인다
    expect(item?.[1]).toContain("hidden");
    expect(item?.[1]).toContain("app:block");
    // 지원정책·데이터·한계 같은 다른 더 보기 메뉴는 웹에서도 보인다
    expect(html).toContain('href="/policy"');
  });
});
