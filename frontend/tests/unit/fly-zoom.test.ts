import { describe, expect, it } from "vitest";

import { flyZoom } from "@/lib/naver-map";

describe("flyZoom", () => {
  it("추천 상권·검색은 지금 배율과 상관없이 반경이 들어오는 배율로 맞춘다", () => {
    expect(flyZoom(11, 500, "radius")).toBe(15);
    expect(flyZoom(19, 500, "radius")).toBe(15);
  });

  it("행정동 기준은 보던 배율을 그대로 둔다", () => {
    expect(flyZoom(13, 500, "keep")).toBe(13);
  });

  it("GPS 는 한 단계 이상 확대하되 18을 넘지 않는다", () => {
    expect(flyZoom(11, 500)).toBe(15);
    expect(flyZoom(16, 500)).toBe(17);
    expect(flyZoom(20, 500)).toBe(18);
  });
});
