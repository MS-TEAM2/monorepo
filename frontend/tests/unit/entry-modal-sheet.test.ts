import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { EntryModal } from "@/components/screens/entry-modal";
import type { EntryDraft } from "@/lib/entry-draft";
import { CATEGORIES, INITIAL_PIN, NEIGHBORHOODS } from "@/lib/mock/startup/data";

// 앱(웹뷰)에서는 하단 창이 접힌 채로 시작한다
vi.mock("@/hooks/use-app-mode", () => ({ useAppMode: () => true }));

const COMPLETE: EntryDraft = {
  neighborhood: NEIGHBORHOODS[0]!,
  categories: [CATEGORIES[0]!],
  radiusM: 500,
  areaBasis: "radius",
  pin: INITIAL_PIN,
};

function render(hasResults: boolean) {
  return renderToStaticMarkup(
    createElement(EntryModal, {
      draft: COMPLETE,
      onChange: vi.fn(),
      onAnalyze: vi.fn(),
      picking: false,
      onPickingChange: vi.fn(),
      onLocate: vi.fn(),
      applied: true,
      collapseKey: 0,
      hasResults,
    }),
  );
}

describe("EntryModal 접힌 하단 창 (SCRUM-382)", () => {
  it("분석 전에는 제목과 요약 바만 보여 주고 분석하기 버튼을 두지 않는다", () => {
    const markup = render(false);
    expect(markup).toContain("어디서 시작할까요?");
    expect(markup).toContain('aria-label="고른 조건"');
    expect(markup).not.toMatch(/>분석하기</);
    expect(markup).not.toMatch(/>결과 보기</);
  });

  it("요약 칸마다 무엇을 열지 읽어 주는 버튼이다", () => {
    const n = NEIGHBORHOODS[0]!;
    const markup = render(false);
    expect(markup).toContain(`aria-label="위치: ${n.gu.replace(/구$/, "")} ${n.shortName}, 상권 선택 열기"`);
    expect(markup).toContain('aria-label="반경: 500m, 분석 범위 열기"');
    expect(markup).toMatch(/aria-label="업종: [^"]+, 업종 선택 열기"/);
  });

  it("분석 후에는 제목을 바꾸고 요약 바 옆에 결과 보기를 둔다", () => {
    const markup = render(true);
    expect(markup).toContain("분석 결과 보기");
    expect(markup).toMatch(/>결과 보기</);
    expect(markup).not.toMatch(/>분석하기</);
  });

  it("정적 HTML 에서는 힌트를 재생하지 않는다", () => {
    expect(render(false)).not.toContain("data-sheet-hint");
  });
});
