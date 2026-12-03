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
  it("업종을 여러 개 골랐고 지금 업종이 후보에 없으면 첫 업종이다 (예전 업종을 넘기지 않는다)", () => {
    const result = summaryCategoryFor({ categories: [chinese, fastfood], allCategories: CATEGORIES, current: korean });
    expect(result.id).toBe("chinese");
  });

  it("여러 개 골랐고 지금 업종이 후보에 있으면 그 업종을 둔다", () => {
    const result = summaryCategoryFor({
      categories: [chinese, fastfood],
      allCategories: CATEGORIES,
      current: fastfood,
    });
    expect(result.id).toBe("fastfood");
  });

  it("업종을 1개만 골랐으면 그 업종이다", () => {
    const result = summaryCategoryFor({ categories: [chinese], allCategories: CATEGORIES, current: korean });
    expect(result.id).toBe("chinese");
  });

  it("전체 업종이면 지금 업종을 그대로 둔다", () => {
    expect(summaryCategoryFor({ categories: [], allCategories: CATEGORIES, current: korean }).id).toBe("korean");
  });
});
