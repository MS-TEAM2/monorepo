import { describe, expect, it } from "vitest";

import { goChoices, goConfirmTitle, initialPick } from "@/lib/go-confirm";
import { CATEGORIES } from "@/lib/mock/startup/data";

describe("진단·계약서 확인 창", () => {
  const japanese = CATEGORIES.find((c) => c.label === "일식")!;
  const cafe = CATEGORIES.find((c) => c.label === "카페")!;

  it("고른 업종이 하나면 그 업종을 준다(확인 창 없이 바로 간다). 표에서 고른 업종은 그 이름으로 묻는다", () => {
    expect(initialPick([japanese])).toBe(japanese);
    expect(goConfirmTitle("diagnose", japanese)).toBe("일식으로 진단하시겠습니까?");
    expect(goConfirmTitle("contract", cafe)).toBe("카페로 계약서를 검토할까요?");
  });

  it("여러 개나 전체면 하나를 고를 때까지 비워 두고, 고를 수 있는 업종을 준다", () => {
    expect(initialPick([japanese, cafe])).toBeNull();
    expect(initialPick([])).toBeNull();
    expect(goChoices([japanese, cafe], CATEGORIES)).toEqual([japanese, cafe]);
    expect(goChoices([], CATEGORIES)).toBe(CATEGORIES);
    expect(goConfirmTitle("diagnose", null)).toBe("어떤 업종으로 진단할까요?");
  });
});
