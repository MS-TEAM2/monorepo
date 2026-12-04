import { describe, expect, it } from "vitest";

import { NO_DATA } from "@/lib/area-summary";
import { activeText, countText, numText } from "@/lib/explore-count-text";

describe("상권 요약 값 글자 (SCRUM-351)", () => {
  it("조회 중이고 값이 없으면 null 을 돌려줘 스켈레톤 자리가 된다", () => {
    expect(activeText(null, true)).toBeNull();
    expect(countText(null, true)).toBeNull();
    expect(countText(undefined, true)).toBeNull();
    expect(numText(null, true)).toBeNull();
  });

  it("조회가 끝났는데 값이 없으면 자료 없음·- 을 보여 준다", () => {
    expect(activeText(null, false)).toBe(NO_DATA);
    expect(countText(null, false)).toBe("-");
    expect(numText(null, false)).toBe("-");
  });

  it("값이 있으면 조회 중이어도 값을 보여 준다", () => {
    expect(activeText({ activeCount: 1234 }, true)).toBe("1,234건");
    expect(numText(0, true)).toBe("0건");
    expect(countText({ status: "exact", display: "12" }, true)).toBe("12건");
    expect(countText({ status: "masked", display: "5건 미만" }, false)).toBe("5건 미만");
  });
});
