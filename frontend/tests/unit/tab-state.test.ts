import { afterEach, describe, expect, it } from "vitest";

import {
  beginGlobalNavigation,
  endGlobalNavigation,
  forgetAllTabState,
  initialTabValue,
  isGlobalNavigation,
  recallTabValue,
  stashTabValue,
  takeSavedScroll,
} from "@/lib/tab-state";

afterEach(() => {
  forgetAllTabState();
});

describe("글로벌 네비게이션으로 사라질 때만 작업 상태를 남긴다", () => {
  it("글로벌 네비게이션 중에 보관하면 돌아왔을 때 복원한다", () => {
    beginGlobalNavigation(null, 0);
    stashTabValue("diagnose.page", 2);

    expect(initialTabValue("diagnose.page", 0)).toBe(2);
  });

  it("글로벌 네비게이션이 아닐 때 사라진 값은 남기지 않는다 (링크 이동·뒤로 가기)", () => {
    stashTabValue("diagnose.page", 2);
    beginGlobalNavigation(null, 0);

    expect(initialTabValue("diagnose.page", 0)).toBe(0);
  });

  it("글로벌 네비게이션이 아닐 때 돌아오면 보관한 값을 쓰지 않는다", () => {
    beginGlobalNavigation(null, 0);
    stashTabValue("diagnose.page", 2);
    endGlobalNavigation();

    expect(initialTabValue("diagnose.page", 0)).toBe(0);
  });

  it("글로벌 네비게이션이 아닌 이동으로 사라지면 이전에 남긴 값도 버린다", () => {
    beginGlobalNavigation(null, 0);
    stashTabValue("diagnose.page", 2);
    endGlobalNavigation();
    stashTabValue("diagnose.page", 1);
    beginGlobalNavigation(null, 0);

    expect(initialTabValue("diagnose.page", 0)).toBe(0);
  });

  it("초기값은 함수로도 줄 수 있고 보관한 값이 있으면 부르지 않는다", () => {
    expect(initialTabValue("contract.files", () => [1])).toEqual([1]);

    beginGlobalNavigation(null, 0);
    stashTabValue("contract.files", [7]);
    expect(
      initialTabValue("contract.files", () => {
        throw new Error("부르면 안 된다");
      }),
    ).toEqual([7]);
  });

  it("외부 객체(지도)의 값도 같은 규칙으로 보관한다", () => {
    stashTabValue("explore.camera", { zoom: 15 });
    expect(recallTabValue("explore.camera")).toBeUndefined();

    beginGlobalNavigation(null, 0);
    stashTabValue("explore.camera", { zoom: 15 });
    expect(recallTabValue("explore.camera")).toEqual({ zoom: 15 });

    endGlobalNavigation();
    expect(recallTabValue("explore.camera")).toBeUndefined();
  });
});

describe("스크롤 위치", () => {
  it("글로벌 네비게이션으로 돌아왔을 때 탭별로 한 번만 꺼낸다", () => {
    beginGlobalNavigation("/contract", 420);

    expect(takeSavedScroll("/contract")).toBe(420);
    expect(takeSavedScroll("/contract")).toBeNull();
    expect(takeSavedScroll("/explore")).toBeNull();
  });

  it("글로벌 네비게이션이 끝난 뒤에는 꺼내지 않는다", () => {
    beginGlobalNavigation("/contract", 420);
    endGlobalNavigation();

    expect(takeSavedScroll("/contract")).toBeNull();
  });
});

describe("로그아웃", () => {
  it("보관한 작업 상태와 스크롤을 모두 지우고 보존 표시도 끈다", () => {
    beginGlobalNavigation("/contract", 420);
    stashTabValue("contract.files", [1]);

    forgetAllTabState();
    beginGlobalNavigation(null, 0);

    expect(isGlobalNavigation()).toBe(true);
    expect(initialTabValue("contract.files", [])).toEqual([]);
    expect(takeSavedScroll("/contract")).toBeNull();
    forgetAllTabState();
    expect(isGlobalNavigation()).toBe(false);
  });
});
