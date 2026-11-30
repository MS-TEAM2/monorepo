import { describe, expect, it } from "vitest";

import { CATEGORIES } from "@/lib/categories";
import { particleRo } from "@/lib/korean-particle";

describe("조사 로·으로", () => {
  it("받침이 없거나 ㄹ 받침이면 로, 그 밖의 받침이면 으로", () => {
    expect(particleRo("카페")).toBe("로");
    expect(particleRo("패스트푸드")).toBe("로");
    expect(particleRo("서울")).toBe("로");
    expect(particleRo("한식")).toBe("으로");
    expect(particleRo("제과점")).toBe("으로");
    expect(particleRo("호프·치킨")).toBe("으로");
  });

  it("한글로 끝나지 않거나 빈 값이면 (으)로", () => {
    expect(particleRo("")).toBe("(으)로");
    expect(particleRo("ABC")).toBe("(으)로");
  });

  it("외식 9종 업종 이름에 모두 맞는 조사를 고른다", () => {
    const result = Object.fromEntries(CATEGORIES.map((c) => [c.name, particleRo(c.name)]));
    expect(result).toEqual({
      한식: "으로",
      중식: "으로",
      일식: "으로",
      양식: "으로",
      제과점: "으로",
      패스트푸드: "로",
      분식: "으로",
      "호프·치킨": "으로",
      카페: "로",
    });
  });
});
