import { describe, expect, it } from "vitest";

import {
  HEADER_NAV_ITEMS,
  isAppTab,
  isNavActive,
  MORE_NAV_ITEMS,
  NAV_ITEMS,
  shouldNavigateOnPress,
  WEB_TAB_ITEMS,
} from "@/lib/navigation";

describe("NAV_ITEMS", () => {
  it("Notion 화면 목록 경로와 팀 회의로 추가한 지원정책 경로를 순서대로 가진다", () => {
    expect(NAV_ITEMS.map((item) => item.href)).toEqual([
      "/explore",
      "/diagnose",
      "/contract",
      "/guide",
      "/policy",
      "/about-data",
    ]);
  });

  it("하단 탭 이름은 4글자 이내다", () => {
    for (const item of NAV_ITEMS) {
      expect(item.shortLabel.length).toBeLessThanOrEqual(4);
    }
  });
});

describe("isNavActive", () => {
  it("루트는 정확히 / 일 때만 활성이다", () => {
    expect(isNavActive("/", "/")).toBe(true);
    expect(isNavActive("/explore", "/")).toBe(false);
  });

  it("같은 경로와 하위 경로를 활성으로 본다", () => {
    expect(isNavActive("/contract", "/contract")).toBe(true);
    expect(isNavActive("/contract/review", "/contract")).toBe(true);
  });

  it("끝 슬래시를 무시한다", () => {
    expect(isNavActive("/guide/", "/guide")).toBe(true);
  });

  it("비슷한 접두어는 활성으로 보지 않는다", () => {
    expect(isNavActive("/guidebook", "/guide")).toBe(false);
  });
});

describe("HEADER_NAV_ITEMS (SCRUM-193)", () => {
  it("헤더에서는 데이터·한계를 빼고 나머지 메뉴는 순서대로 둔다", () => {
    expect(HEADER_NAV_ITEMS.map((item) => item.href)).toEqual(
      NAV_ITEMS.filter((item) => item.href !== "/about-data").map((item) => item.href),
    );
    expect(HEADER_NAV_ITEMS.some((item) => item.href === "/about-data")).toBe(false);
  });

  it("하단 탭(NAV_ITEMS)에는 데이터·한계가 남는다", () => {
    expect(NAV_ITEMS.some((item) => item.href === "/about-data")).toBe(true);
  });
});

describe("isAppTab", () => {
  it("앱 하단 탭은 데이터·한계를 빼고 시안의 다섯 메뉴만 둔다 (SCRUM-238)", () => {
    expect(NAV_ITEMS.filter(isAppTab).map((item) => item.shortLabel)).toEqual([
      "지도",
      "진단",
      "계약서",
      "체크",
      "지원정책",
    ]);
  });
});

describe("WEB_TAB_ITEMS · MORE_NAV_ITEMS", () => {
  it("웹 하단 탭은 네 메뉴만 두고, 지원정책·데이터·한계는 더 보기로 옮긴다", () => {
    expect(WEB_TAB_ITEMS.map((item) => item.href)).toEqual(["/explore", "/diagnose", "/contract", "/guide"]);
    expect(MORE_NAV_ITEMS.map((item) => item.href)).toEqual(["/policy", "/about-data"]);
  });
});

describe("누르는 순간 이동 (shouldNavigateOnPress)", () => {
  const press = { button: 0, isPrimary: true, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
  const other = { current: false, loginRequired: false };

  it("다른 탭을 주 버튼·첫 손가락으로 누르면 바로 옮긴다", () => {
    expect(shouldNavigateOnPress(press, other)).toBe(true);
  });

  it("보고 있는 탭이거나 로그인 안내가 필요하면 click 에 맡긴다", () => {
    expect(shouldNavigateOnPress(press, { current: true, loginRequired: false })).toBe(false);
    expect(shouldNavigateOnPress(press, { current: false, loginRequired: true })).toBe(false);
  });

  it("보조 키·오른쪽 버튼·두 번째 손가락은 원래 링크 동작에 맡긴다", () => {
    expect(shouldNavigateOnPress({ ...press, metaKey: true }, other)).toBe(false);
    expect(shouldNavigateOnPress({ ...press, ctrlKey: true }, other)).toBe(false);
    expect(shouldNavigateOnPress({ ...press, shiftKey: true }, other)).toBe(false);
    expect(shouldNavigateOnPress({ ...press, altKey: true }, other)).toBe(false);
    expect(shouldNavigateOnPress({ ...press, button: 2 }, other)).toBe(false);
    expect(shouldNavigateOnPress({ ...press, isPrimary: false }, other)).toBe(false);
  });
});
