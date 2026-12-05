import { beforeEach, describe, expect, it } from "vitest";

import { markPopped, recordNavigation, resetNavHistory, resolveBack } from "@/lib/nav-history";

describe("nav-history", () => {
  beforeEach(() => resetNavHistory());

  it("주소로 직접 연 화면은 상위 화면으로 간다", () => {
    recordNavigation("/settings", false);
    expect(resolveBack()).toBe("fallback");
  });

  it("화면 안 링크로 들어온 화면은 이전 화면으로 돌아간다", () => {
    recordNavigation("/saved", false);
    recordNavigation("/settings", false);
    expect(resolveBack()).toBe("back");
  });

  it("글로벌 네비게이션으로 도착한 화면은 상위 화면으로 간다 (마이페이지→계약 내역→체크리스트→마이페이지)", () => {
    recordNavigation("/saved", false);
    recordNavigation("/saved/contracts", false);
    recordNavigation("/guide", true);
    recordNavigation("/saved/contracts", true);
    expect(resolveBack()).toBe("fallback");
  });

  it("글로벌 네비게이션으로 온 화면에서 한 단계 더 들어가면 그 화면으로 돌아간다", () => {
    recordNavigation("/guide", false);
    recordNavigation("/saved/contracts", true);
    recordNavigation("/saved/contracts/1", false);
    expect(resolveBack()).toBe("back");
  });

  it("뒤로 가기(popstate) 후에는 기록을 되감는다", () => {
    recordNavigation("/guide", false);
    recordNavigation("/saved/contracts", true);
    recordNavigation("/saved/contracts/1", false);
    markPopped();
    recordNavigation("/saved/contracts", false);
    // 계약 내역은 글로벌 네비게이션으로 온 화면이었으므로 되감은 뒤에도 상위 화면으로 간다
    expect(resolveBack()).toBe("fallback");
  });

  it("같은 경로가 이어지면 새 기록으로 치지 않는다", () => {
    recordNavigation("/settings", false);
    recordNavigation("/settings", false);
    expect(resolveBack()).toBe("fallback");
  });

  it("기록에 없는 화면으로 되돌아오면 새로 시작한다", () => {
    recordNavigation("/a", false);
    markPopped();
    recordNavigation("/z", false);
    expect(resolveBack()).toBe("fallback");
  });
});
