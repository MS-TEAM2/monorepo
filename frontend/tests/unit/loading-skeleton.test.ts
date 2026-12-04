import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { HomeContinueSkeleton } from "@/components/home/home-continue";
import { DiagnosisOptionsSkeleton } from "@/components/screens/contract-diagnosis-picker";
import { ContractRecordListView, ContractRecordSkeleton } from "@/components/screens/contract-record-list";
import { INITIAL_CONTRACT_LIST } from "@/lib/contract-records";

/** 목록·카드를 불러오는 동안의 자리 표시 (SCRUM-323) */

const count = (html: string, needle: string) => html.split(needle).length - 1;
const html = (element: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(element).replaceAll("<!-- -->", "");

const SKELETONS = [
  {
    name: "계약 기록",
    render: () => html(createElement(ContractRecordSkeleton)),
    message: "계약 기록을 불러오는 중이에요…",
  },
  {
    name: "진단 선택",
    render: () => html(createElement(DiagnosisOptionsSkeleton)),
    message: "진단 기록을 불러오는 중이에요…",
  },
  {
    name: "홈 최근 진단",
    render: () => html(createElement(HomeContinueSkeleton)),
    message: "최근 진단을 확인하는 중이에요…",
  },
] as const;

describe.each(SKELETONS)("$name 스켈레톤", ({ render, message }) => {
  it("읽기 프로그램에는 불러오는 중임을 알리고 그림 칸은 숨긴다", () => {
    const markup = render();

    expect(markup).toContain('role="status"');
    expect(markup).toContain('aria-live="polite"');
    expect(markup).toContain(`<span class="sr-only">${message}</span>`);
    expect(markup).toContain('aria-hidden="true"');
  });

  it("모든 막대가 동작 줄이기 설정에서는 깜빡이지 않는다", () => {
    const markup = render();
    const bars = count(markup, 'data-slot="skeleton"');

    expect(bars).toBeGreaterThan(0);
    expect(count(markup, "motion-reduce:animate-none")).toBe(bars);
  });

  it("카드 바탕에서도 보이게 선 색으로 칠한다", () => {
    expect(render()).not.toContain("bg-muted");
  });
});

describe("카드 개수", () => {
  it("rows 만큼 카드 자리를 그린다", () => {
    expect(count(html(createElement(ContractRecordSkeleton, { rows: 2 })), "<li ")).toBe(2);
    expect(count(html(createElement(DiagnosisOptionsSkeleton, { rows: 1 })), "<li ")).toBe(1);
    expect(count(html(createElement(ContractRecordSkeleton)), "<li ")).toBe(3);
    expect(count(html(createElement(DiagnosisOptionsSkeleton)), "<li ")).toBe(3);
  });
});

describe("계약 기록 목록의 불러오는 중", () => {
  const render = (state: Partial<typeof INITIAL_CONTRACT_LIST>) =>
    html(
      createElement(ContractRecordListView, {
        ...INITIAL_CONTRACT_LIST,
        loading: false,
        ...state,
        now: new Date("2026-12-01T00:00:00Z"),
        sample: false,
        loadMore: vi.fn(),
        retry: vi.fn(),
        onUploadNew: vi.fn(),
      }),
    );

  it("처음 불러올 때는 스켈레톤 3칸을 보이고 빈 목록 안내는 숨긴다", () => {
    const markup = render({ loading: true, items: [] });

    expect(count(markup, 'data-slot="skeleton"')).toBeGreaterThan(0);
    expect(markup).toContain("계약 기록을 불러오는 중이에요…");
    expect(markup).not.toContain("아직 검토한 계약서가 없어요");
    expect(markup).not.toContain("더 보기");
  });

  it("불러오지 않을 때는 스켈레톤이 없다", () => {
    expect(render({ loading: false, items: [] })).not.toContain('data-slot="skeleton"');
  });
});
