import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ChecklistCardView } from "@/components/screens/my-checklist-card";
import { buildChecklistGroups, effectiveConditions, reportTypeFor } from "@/lib/checklist/filter";
import { conditionsFromKeys, summarizeChecklist, VISIBLE_CHECKLIST } from "@/lib/checklist/summary";
import type { ChecklistEntry } from "@/lib/checklist/types";

const BASE = VISIBLE_CHECKLIST.entries[0];
const entry = (patch: Partial<ChecklistEntry>): ChecklistEntry => ({ ...BASE, ...patch });

// 휴게음식점 항목 2개 + 일반음식점만 1개 + 프랜차이즈 조건부 1개
const ENTRIES: ChecklistEntry[] = [
  entry({ id: "a", reportTypes: ["휴게음식점", "일반음식점"], condition: { text: "모두" } }),
  entry({ id: "b", reportTypes: ["휴게음식점"], condition: { text: "모두" } }),
  entry({ id: "c", reportTypes: ["일반음식점"], condition: { text: "모두" } }),
  entry({ id: "d", reportTypes: ["휴게음식점"], condition: { text: "가맹점", keys: ["franchise"] } }),
];

describe("체크리스트 진행률 (SCRUM-282)", () => {
  it("신고 종류에 맞는 항목만 세고, 조건부 항목은 고른 조건이 맞을 때만 센다", () => {
    expect(
      summarizeChecklist({ category: "cafe", reportType: "휴게음식점", conditions: [], done: ["a"] }, ENTRIES),
    ).toEqual({ category: "cafe", reportType: "휴게음식점", done: 1, total: 2, percent: 50 });
    expect(
      summarizeChecklist(
        { category: "cafe", reportType: "휴게음식점", conditions: ["franchise"], done: ["a", "d"] },
        ENTRIES,
      ),
    ).toMatchObject({ done: 2, total: 3, percent: 67 });
  });

  it("지금 항목에 없는 완료 id 는 세지 않는다", () => {
    expect(
      summarizeChecklist(
        { category: "cafe", reportType: "휴게음식점", conditions: [], done: ["a", "c", "removed"] },
        ENTRIES,
      ),
    ).toMatchObject({ done: 1, total: 2 });
  });

  it("카페에서 신고 종류를 아직 안 골랐으면 셀 항목이 없다", () => {
    expect(summarizeChecklist({ category: "cafe", reportType: null, conditions: [], done: [] }, ENTRIES)).toEqual({
      category: "cafe",
      reportType: null,
      done: 0,
      total: 0,
      percent: 0,
    });
  });

  it("실제 항목으로 센 전체 수가 체크리스트 화면의 계산과 같다", () => {
    const record = { category: "korean" as const, reportType: null, conditions: [], done: [] };
    const reportType = reportTypeFor(record.category);
    expect(reportType).not.toBeNull();
    if (!reportType) return;
    const groups = buildChecklistGroups(
      VISIBLE_CHECKLIST.entries,
      reportType,
      effectiveConditions(record.category, conditionsFromKeys(record.conditions)),
    );
    expect(summarizeChecklist(record).total).toBe(groups.flatMap((g) => g.items).length);
  });
});

describe("마이페이지 체크리스트 카드", () => {
  const noop = () => {};
  const render = (props: Partial<Parameters<typeof ChecklistCardView>[0]>) =>
    renderToStaticMarkup(createElement(ChecklistCardView, { summary: null, updatedAt: null, onOpen: noop, ...props }));

  it("기록이 없으면 시작 안내를 보여 준다", () => {
    const markup = render({});
    expect(markup).toContain("아직 체크리스트를 시작하지 않았어요.");
    expect(markup).toContain("체크리스트 시작하기");
  });

  it("기록이 있으면 업종·신고 종류·진행률·저장 시각을 보여 준다", () => {
    const markup = render({
      summary: { category: "cafe", reportType: "휴게음식점", done: 3, total: 8, percent: 38 },
      updatedAt: "2026-12-02T03:04:00Z",
    });
    expect(markup).toContain("카페");
    expect(markup).toContain("· 휴게음식점");
    expect(markup).toContain("3/8 완료 · 38%");
    expect(markup).toContain('aria-valuenow="38"');
    expect(markup).toContain("이어서 하기");
    expect(markup).toMatch(/2026\.12\.0\d \d\d:\d\d 저장/);
  });

  it("셀 항목이 없으면 진행률 대신 신고 종류 안내, 저장 시각이 없으면 빼고 그린다", () => {
    const markup = render({ summary: { category: "cafe", reportType: null, done: 0, total: 0, percent: 0 } });
    expect(markup).toContain("신고 종류를 고르면 할 일이 보여요.");
    expect(markup).not.toContain("progressbar");
    expect(markup).not.toContain("저장</p>");
  });
});
