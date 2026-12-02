import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ value: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.value, useRouter: () => ({ push: vi.fn() }) }));

import { BottomTabBar } from "@/components/layout/bottom-tab-bar";

function currentLinks(markup: string): string[] {
  return [...markup.matchAll(/<a\s[^>]*>/g)]
    .map((match) => match[0])
    .filter((tag) => tag.includes('aria-current="page"'))
    .map((tag) => /href="([^"]+)"/.exec(tag)?.[1] ?? "");
}

/** 웹 탭 목록(앱에서 숨김)과 앱 탭 목록(웹에서 숨김)을 나눈다 */
function lists(markup: string): { web: string; app: string } {
  const uls = [...markup.matchAll(/<ul class="([^"]*)">(.*?)<\/ul>/g)];
  const web = uls.find((m) => m[1].split(" ").includes("app:hidden"));
  const app = uls.find((m) => m[1].split(" ").includes("app:grid"));
  return { web: web?.[2] ?? "", app: app?.[2] ?? "" };
}

describe("BottomTabBar", () => {
  beforeEach(() => {
    pathname.value = "/";
  });

  it("웹 탭은 지도·진단·계약서·체크·MY 다섯 칸이다", () => {
    const markup = renderToStaticMarkup(createElement(BottomTabBar));
    const hrefs = [...lists(markup).web.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);

    expect(hrefs).toEqual(["/explore", "/diagnose", "/contract", "/guide", "/saved"]);
    expect(markup).toContain("하단 메뉴");
  });

  it("웹: 홈에서는 강조되는 탭이 없다", () => {
    const markup = renderToStaticMarkup(createElement(BottomTabBar));

    expect(currentLinks(lists(markup).web)).toEqual([]);
  });

  it("하위 경로에서도 웹·앱 목록마다 해당 탭 하나에만 aria-current를 붙인다", () => {
    pathname.value = "/contract/review";
    const { web, app } = lists(renderToStaticMarkup(createElement(BottomTabBar)));

    expect(currentLinks(web)).toEqual(["/contract"]);
    expect(currentLinks(app)).toEqual(["/contract"]);
  });

  it("앱 탭은 지도·진단·계약서·체크·MY 다섯 칸이고, 체크는 계약서와 MY 사이에서 체크리스트로 간다", () => {
    const { app } = lists(renderToStaticMarkup(createElement(BottomTabBar)));
    const items = [...app.matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1]);

    expect(items.map((body) => /href="([^"]+)"/.exec(body)?.[1])).toEqual([
      "/explore",
      "/diagnose",
      "/contract",
      "/guide",
      "/saved",
    ]);
    expect(items[3]).toContain("체크");
    expect(items[4]).toContain("MY");
    expect(app).not.toContain("홈");
  });

  it("앱: 첫 화면(/)은 지도라서 지도 탭이 강조된다", () => {
    const { app } = lists(renderToStaticMarkup(createElement(BottomTabBar)));

    expect(currentLinks(app)).toEqual(["/explore"]);
  });
});
