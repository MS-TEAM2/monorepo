import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { phaseStates, ringFade } from "@/components/screens/checklist-progress";
import { ChecklistCardView, savedLabel } from "@/components/screens/my-checklist-card";
import { buildChecklistGroups, effectiveConditions, reportTypeFor } from "@/lib/checklist/filter";
import {
  conditionsFromKeys,
  summarizeChecklist,
  VISIBLE_CHECKLIST,
  type ChecklistSummary,
} from "@/lib/checklist/summary";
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
    ).toEqual({
      category: "cafe",
      reportType: "휴게음식점",
      done: 1,
      total: 2,
      percent: 50,
      phases: [{ phase: BASE.phase, done: 1, total: 2 }],
      next: { phase: BASE.phase, title: BASE.title },
    });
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
      phases: [],
      next: null,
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
  const SUMMARY: ChecklistSummary = {
    category: "cafe",
    reportType: "휴게음식점",
    done: 5,
    total: 9,
    percent: 56,
    phases: [
      { phase: "계약 전", done: 3, total: 3 },
      { phase: "영업신고 전", done: 2, total: 4 },
      { phase: "개업 전후", done: 0, total: 2 },
    ],
    next: { phase: "영업신고 전", title: "위생교육 받기" },
  };

  it("다 끝낸 시기는 done, 남은 첫 시기는 current, 그 뒤는 upcoming 이다", () => {
    expect(phaseStates(SUMMARY.phases)).toEqual(["done", "current", "upcoming"]);
    expect(phaseStates([{ phase: "계약 전", done: 2, total: 2 }])).toEqual(["done"]);
    expect(
      phaseStates([
        { phase: "계약 전", done: 0, total: 2 },
        { phase: "개업 전후", done: 1, total: 1 },
      ]),
    ).toEqual(["current", "upcoming"]);
  });

  it("저장 시각은 `12월 2일 저장` 꼴이고 읽을 수 없으면 빈 문자열이다", () => {
    expect(savedLabel("2026-12-02T03:04:00Z")).toMatch(/^12월 [23]일 저장$/);
    expect(savedLabel(null)).toBe("");
    expect(savedLabel("x")).toBe("");
  });

  it("기록이 없으면 한 줄 안내와 시작하기 버튼만 보여 준다", () => {
    const markup = render({});
    expect(markup).toContain("업종에 맞는 준비를 시기별로 챙겨 드려요.");
    expect(markup).toContain(">시작하기</button>");
    expect(markup).not.toContain("시기별 진행");
  });

  it("기록이 있으면 링·제목·시기별 막대·다음 할 일을 보여 준다", () => {
    const markup = render({ summary: SUMMARY, updatedAt: "2026-12-02T03:04:00Z" });
    expect(markup).toContain("카페 창업 준비");
    expect(markup).toMatch(/5\/9개 완료 · 휴게음식점 · 12월 [23]일 저장/);
    expect(markup).toContain('aria-label="시기별 진행"');
    expect(markup.match(/<li[\s>]/g)).toHaveLength(3);
    expect(markup).toMatch(/aria-current="step"(?:(?!<\/li>)[\s\S])*영업신고 전/);
    expect(markup).toContain("다음 할 일");
    expect(markup).toContain("위생교육 받기");
  });

  it("모두 끝냈으면 완료 안내(영업 가능 보장 아님)를 보여 준다", () => {
    const markup = render({
      summary: {
        ...SUMMARY,
        done: 9,
        percent: 100,
        phases: SUMMARY.phases.map((p) => ({ ...p, done: p.total })),
        next: null,
      },
    });
    expect(markup).toContain("모두 챙겼어요");
    expect(markup).toContain("관할 구청");
    expect(markup).not.toContain("다음 할 일");
  });

  it("신고 종류를 아직 안 골랐으면 막대 대신 고르라고 안내한다", () => {
    const markup = render({
      summary: { ...SUMMARY, reportType: null, done: 0, total: 0, percent: 0, phases: [], next: null },
    });
    expect(markup).toContain("신고 종류를 골라 주세요");
    expect(markup).not.toContain("시기별 진행");
  });
});

describe("진행률 링", () => {
  const render = (summary: Parameters<typeof ChecklistCardView>[0]["summary"]) =>
    renderToStaticMarkup(createElement(ChecklistCardView, { summary, updatedAt: null, onOpen: () => {} }));
  const phases = [{ phase: "계약 전" as const, done: 3, total: 4 }];
  const summary = {
    category: "korean" as const,
    reportType: null,
    done: 3,
    total: 4,
    percent: 75,
    phases,
    next: { phase: "계약 전" as const, title: "건축물 용도 확인" },
  };

  it("끝으로 갈수록 흐려지는 구간은 최대 0.2바퀴, 짧으면 진행의 절반이다", () => {
    expect(ringFade(75)).toEqual({ solid: 0.55, end: 0.75 });
    expect(ringFade(20)).toEqual({ solid: 0.1, end: 0.2 });
    expect(ringFade(0)).toEqual({ solid: 0, end: 0 });
    expect(ringFade(130).end).toBe(1);
  });

  it("모두 끝내면 흐리는 구간이 없다", () => {
    expect(ringFade(100, true)).toEqual({ solid: 1, end: 1 });
  });

  it("진행 중이면 SVG 주황 단색 선이고, 끝부분은 점점 흐려지는 조각으로 이어진다", () => {
    const markup = render(summary);
    expect(markup).toContain("stroke-primary");
    expect(markup).not.toContain("conic-gradient");
    const opacities = [...markup.matchAll(/data-ring-fade=""[^>]*opacity:([\d.]+)/g)].map((m) => Number(m[1]));
    expect(opacities).toHaveLength(12);
    expect(opacities[0]).toBeGreaterThan(opacities[11]);
    // 링이 바뀔 때 부드럽게 따라간다
    expect(markup).toContain("motion-safe:transition-[stroke-dasharray,transform,stroke,opacity]");
  });

  it("모두 끝내면 끊김 없는 초록 링이다", () => {
    const markup = render({ ...summary, done: 4, percent: 100, phases: [{ ...phases[0], done: 4 }], next: null });
    expect(markup).toContain("stroke-success-500");
    expect(markup).not.toContain("stroke-primary");
  });
});
