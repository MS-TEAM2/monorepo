import { describe, expect, it } from "vitest";

import { CATEGORIES } from "@/lib/mock/startup/data";
import type { Category } from "@/lib/mock/startup/types";
import { summaryCategoryFor } from "@/lib/summary-category";

function byId(id: string): Category {
  const found = CATEGORIES.find((c) => c.id === id);
  if (!found) throw new Error(id);
  return found;
}

const korean = byId("korean");
const chinese = byId("chinese");
const fastfood = byId("fastfood");

describe("summaryCategoryFor", () => {
  it("업종을 여러 개 골랐으면 요약 칩에서 고른 업종을 넘긴다", () => {
    const result = summaryCategoryFor({
      categories: [chinese, fastfood],
      allCategories: CATEGORIES,
      current: korean,
      pickedId: "fastfood",
    });
    expect(result.id).toBe("fastfood");
  });

  it("칩을 고르지 않았고 지금 업종이 후보에 없으면 첫 업종이다 (예전 업종을 넘기지 않는다)", () => {
    const result = summaryCategoryFor({
      categories: [chinese, fastfood],
      allCategories: CATEGORIES,
      current: korean,
      pickedId: null,
    });
    expect(result.id).toBe("chinese");
  });

  it("칩을 고르지 않았고 지금 업종이 후보에 있으면 그 업종을 둔다", () => {
    const result = summaryCategoryFor({
      categories: [chinese, fastfood],
      allCategories: CATEGORIES,
      current: fastfood,
      pickedId: null,
    });
    expect(result.id).toBe("fastfood");
  });

  it("업종을 1개만 골랐으면 그 업종이다", () => {
    const result = summaryCategoryFor({
      categories: [chinese],
      allCategories: CATEGORIES,
      current: korean,
      pickedId: null,
    });
    expect(result.id).toBe("chinese");
  });

  it("전체 업종이면 9종 중 칩에서 고른 업종, 없으면 지금 업종이다", () => {
    expect(
      summaryCategoryFor({ categories: [], allCategories: CATEGORIES, current: korean, pickedId: "cafe" }).id,
    ).toBe("cafe");
    expect(summaryCategoryFor({ categories: [], allCategories: CATEGORIES, current: korean, pickedId: null }).id).toBe(
      "korean",
    );
  });

  it("후보에 없는 칩 ID는 무시한다", () => {
    const result = summaryCategoryFor({
      categories: [chinese, fastfood],
      allCategories: CATEGORIES,
      current: korean,
      pickedId: "cafe",
    });
    expect(result.id).toBe("chinese");
  });
});
