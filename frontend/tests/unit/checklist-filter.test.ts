import { describe, expect, it } from "vitest";

import {
  NO_CONDITIONS,
  buildChecklistGroups,
  effectiveConditions,
  entriesToShow,
  reportTypeFor,
} from "@/lib/checklist/filter";
import items from "@/lib/checklist/items.json";
import type { ChecklistEntry } from "@/lib/checklist/types";
import { validateChecklist } from "@/lib/checklist/validate";

function entry(overrides: Partial<ChecklistEntry>): ChecklistEntry {
  return {
    id: "item",
    phase: "영업신고 전",
    title: "항목",
    description: "설명",
    tag: "법적 의무",
    reportTypes: ["일반음식점", "휴게음식점", "제과점"],
    condition: { text: "모든 영업자" },
    source: { name: "출처", url: "https://www.law.go.kr" },
    checkedAt: "2026-11-27",
    verified: true,
    ...overrides,
  };
}

const ids = (groups: ReturnType<typeof buildChecklistGroups>) => groups.flatMap((g) => g.items.map((i) => i.entry.id));

describe("reportTypeFor", () => {
  it("카페·패스트푸드는 사용자가 고르도록 null을 돌려준다", () => {
    expect(reportTypeFor("cafe")).toBeNull();
    expect(reportTypeFor("fastfood")).toBeNull();
  });

  it("제과점은 제과점, 나머지 업종은 일반음식점이다", () => {
    expect(reportTypeFor("bakery")).toBe("제과점");
    for (const category of ["korean", "chinese", "japanese", "western", "snack", "pub_chicken"] as const) {
      expect(reportTypeFor(category)).toBe("일반음식점");
    }
  });
});

describe("buildChecklistGroups", () => {
  it("신고 종류가 맞지 않는 항목은 넣지 않는다", () => {
    const entries = [
      entry({ id: "all" }),
      entry({ id: "general-only", reportTypes: ["일반음식점"] }),
      entry({ id: "bakery-only", reportTypes: ["제과점"] }),
    ];
    expect(ids(buildChecklistGroups(entries, "제과점", NO_CONDITIONS))).toEqual(["all", "bakery-only"]);
    expect(ids(buildChecklistGroups(entries, "휴게음식점", NO_CONDITIONS))).toEqual(["all"]);
  });

  it("조건부 항목은 고른 조건이 맞을 때만 넣고 맞은 조건을 알려 준다", () => {
    const conditional = entry({ id: "staff-item", tag: "조건부", condition: { text: "직원을 쓰면", keys: ["staff"] } });
    expect(ids(buildChecklistGroups([conditional], "일반음식점", NO_CONDITIONS))).toEqual([]);

    const groups = buildChecklistGroups([conditional], "일반음식점", { ...NO_CONDITIONS, staff: true });
    expect(groups[0]?.items[0]?.matchedConditions).toEqual(["staff"]);
  });

  it("계약 전 → 영업신고 전 → 개업 전후 순서로 묶고 빈 시기는 뺀다", () => {
    const entries = [entry({ id: "open", phase: "개업 전후" }), entry({ id: "contract", phase: "계약 전" })];
    const groups = buildChecklistGroups(entries, "일반음식점", NO_CONDITIONS);
    expect(groups.map((g) => g.phase)).toEqual(["계약 전", "개업 전후"]);
  });
});

describe("effectiveConditions", () => {
  it("호프·치킨은 술 판매 조건이 늘 켜진다", () => {
    expect(effectiveConditions("pub_chicken", NO_CONDITIONS).alcohol).toBe(true);
    expect(effectiveConditions("korean", NO_CONDITIONS).alcohol).toBe(false);
  });
});

describe("entriesToShow", () => {
  const entries = [entry({ id: "checked" }), entry({ id: "unchecked", verified: false })];

  it("실제 모드에서는 원문과 대조한 항목만 보인다 (R4)", () => {
    const result = entriesToShow(entries, { sampleMode: false });
    expect(result.entries.map((e) => e.id)).toEqual(["checked"]);
    expect(result.sample).toBe(false);
  });

  it("예시 모드에서는 대조 전 항목도 보이고 예시 표시를 켠다", () => {
    const result = entriesToShow(entries, { sampleMode: true });
    expect(result.entries).toHaveLength(2);
    expect(result.sample).toBe(true);
  });

  it("지금 항목 파일은 실제 모드에서 대조한 항목 11개를 보인다", () => {
    const { items: parsed } = validateChecklist(items, { today: "2026-11-30" });
    const { entries } = entriesToShow(parsed, { sampleMode: false });
    expect(entries).toHaveLength(11);
    expect(entries.every((e) => e.verified)).toBe(true);
  });
});
