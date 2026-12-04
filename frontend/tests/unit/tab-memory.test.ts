import { afterEach, describe, expect, it, vi } from "vitest";

import {
  forgetAllTabPaths,
  forgetTabPath,
  rememberPath,
  resolveTabHref,
  subscribeTabMemory,
  tabRootOf,
} from "@/lib/tab-memory";

afterEach(() => {
  forgetAllTabPaths();
});

describe("tabRootOf", () => {
  it.each([
    ["/explore", "/explore"],
    ["/contract/review", "/contract"],
    ["/contract/result/", "/contract"],
    ["/saved/contracts", "/saved"],
    ["/guide", "/guide"],
  ])("%s 는 %s 탭에 속한다", (pathname, root) => {
    expect(tabRootOf(pathname)).toBe(root);
  });

  it.each(["/", "/login", "/auth/callback", "/prototype", "/unknown"])(
    "%s 는 어느 탭에도 속하지 않는다",
    (pathname) => {
      expect(tabRootOf(pathname)).toBeNull();
    },
  );
});

describe("resolveTabHref", () => {
  it("다른 탭에서 오면 그 탭의 마지막 화면으로 간다", () => {
    rememberPath("/contract/review", "?id=abc");

    expect(resolveTabHref("/contract", "/explore")).toBe("/contract/review?id=abc");
  });

  it("이미 그 탭에 있으면 첫 화면으로 간다", () => {
    rememberPath("/contract/review", "?id=abc");

    expect(resolveTabHref("/contract", "/contract/review")).toBe("/contract");
    expect(resolveTabHref("/contract", "/contract")).toBe("/contract");
  });

  it("기억한 화면이 없으면 첫 화면이다", () => {
    expect(resolveTabHref("/diagnose", "/explore")).toBe("/diagnose");
  });

  it("탭마다 따로 기억하고 가장 최근 화면을 쓴다", () => {
    rememberPath("/contract/review", "?id=a");
    rememberPath("/contract/result", "?id=b");
    rememberPath("/diagnose", "");

    expect(resolveTabHref("/contract", "/explore")).toBe("/contract/result?id=b");
    expect(resolveTabHref("/diagnose", "/explore")).toBe("/diagnose");
  });

  it("끝의 슬래시는 무시하고 탭에 속하지 않는 화면은 기억하지 않는다", () => {
    rememberPath("/contract/review/", "?id=a");
    rememberPath("/login", "?returnTo=/contract");

    expect(resolveTabHref("/contract", "/explore")).toBe("/contract/review?id=a");
    expect(tabRootOf("/login")).toBeNull();
  });
});

describe("기억 지우기", () => {
  it("한 탭만 지운다 (보던 계약이 만료돼 더는 열리지 않을 때)", () => {
    rememberPath("/contract/review", "?id=a");
    rememberPath("/diagnose", "");

    forgetTabPath("/contract");

    expect(resolveTabHref("/contract", "/explore")).toBe("/contract");
    expect(resolveTabHref("/diagnose", "/explore")).toBe("/diagnose");
  });

  it("로그아웃하면 모두 지운다", () => {
    rememberPath("/contract/review", "?id=a");
    rememberPath("/saved/diagnoses", "");

    forgetAllTabPaths();

    expect(resolveTabHref("/contract", "/explore")).toBe("/contract");
    expect(resolveTabHref("/saved", "/explore")).toBe("/saved");
  });

  it("기억이 바뀔 때만 구독자에게 알린다", () => {
    const listener = vi.fn();
    const off = subscribeTabMemory(listener);

    rememberPath("/contract", "");
    rememberPath("/contract", "");
    forgetTabPath("/contract");
    forgetAllTabPaths();
    off();
    rememberPath("/contract", "");

    expect(listener).toHaveBeenCalledTimes(2);
  });
});
