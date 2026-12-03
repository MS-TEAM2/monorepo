import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { areaValue, EntryModal, SEOUL_ONLY_MESSAGE, splitSeoulCandidates } from "@/components/screens/entry-modal";
import { EMPTY_DRAFT, type EntryDraft } from "@/lib/entry-draft";
import { CATEGORIES, INITIAL_PIN, NEIGHBORHOODS } from "@/lib/mock/startup/data";

const COMPLETE: EntryDraft = {
  neighborhood: NEIGHBORHOODS[0]!,
  categories: [CATEGORIES[0]!],
  radiusM: 500,
  areaBasis: "radius",
  pin: INITIAL_PIN,
};

function render(draft: EntryDraft = COMPLETE, applied = true) {
  return renderToStaticMarkup(
    createElement(EntryModal, {
      draft,
      onChange: vi.fn(),
      onAnalyze: vi.fn(),
      picking: false,
      onPickingChange: vi.fn(),
      onLocate: vi.fn(),
      applied,
      collapseKey: 0,
    }),
  );
}

describe("areaValue", () => {
  it("반경 기준이면 거리, 행정동 기준이면 관심 상권의 행정동 이름을 보여 준다", () => {
    expect(areaValue(COMPLETE)).toBe("500m");
    expect(areaValue({ ...COMPLETE, radiusM: 1000 })).toBe("1km");
    expect(areaValue({ ...COMPLETE, areaBasis: "dong" })).toBe(NEIGHBORHOODS[0]!.shortName);
    expect(areaValue({ ...EMPTY_DRAFT, areaBasis: "dong" })).toBe("행정동");
  });

  it("행정동 기준을 고르면 조건 값에 반경 거리를 보여 주지 않는다", () => {
    const markup = render({ ...COMPLETE, areaBasis: "dong" });
    expect(markup).not.toContain("500m");
  });
});

describe("EntryModal", () => {
  it("분석한 뒤에는 분석하기 대신 결과로 가는 버튼을 보여 준다", () => {
    const before = render();
    expect(before).toContain("분석하기");
    const after = renderToStaticMarkup(
      createElement(EntryModal, {
        draft: COMPLETE,
        onChange: vi.fn(),
        onAnalyze: vi.fn(),
        picking: false,
        onPickingChange: vi.fn(),
        onLocate: vi.fn(),
        applied: true,
        collapseKey: 0,
        hasResults: true,
      }),
    );
    expect(after).toContain("결과 보기");
    expect(after).toContain("조건을 바꾸면 결과에 바로 반영돼요");
    expect(after).not.toMatch(/>분석하기</);
  });

  it("shows the three items with current values without covering the map", () => {
    const markup = render();

    expect(markup).not.toContain('aria-modal="true"');
    for (const label of ["관심 상권", "업종 선택", "분석 범위"]) expect(markup).toContain(label);
    // 장소(관심 상권 → 분석 범위)를 정한 뒤 업종으로 거른다
    expect(markup).toMatch(/1\.<\/span> 관심 상권/);
    expect(markup).toMatch(/2\.<\/span> 분석 범위/);
    expect(markup).toMatch(/3\.<\/span> 업종 선택/);
    expect(markup).toContain(NEIGHBORHOODS[0].shortName);
    expect(markup).toContain(CATEGORIES[0].label);
    expect(markup).toContain("500m");
  });

  it("hides options until an item is chosen and has no feature shortcuts", () => {
    const markup = render();

    expect(markup).not.toContain('id="entry-options-');
    expect(markup).not.toContain(NEIGHBORHOODS[1].name);
    expect(markup).not.toContain("계약서 검토하기");
  });

  it("starts with no area, all 9 categories and the default 500m radius (specs/area-map R3)", () => {
    const markup = render(EMPTY_DRAFT, false);

    expect(markup.match(/선택해 주세요/g)).toHaveLength(1);
    expect(markup).not.toContain(NEIGHBORHOODS[0].shortName);
    expect(markup).toContain("전체 9종");
    expect(markup).toContain("500m");
    expect(markup).not.toContain("닫기");
    expect(markup).toContain("관심 상권을 고르면 바로 지도에 보여 드려요");
    expect(markup.match(/disabled=""/g)).toHaveLength(1);
  });

  it("allows analyzing with several categories", () => {
    const markup = render({ ...COMPLETE, categories: [CATEGORIES[0]!, CATEGORIES[1]!] });

    expect(markup).toContain(`${CATEGORIES[0]!.label} 외 1`);
    expect(markup).not.toContain('disabled=""');
  });

  it("applies changes right away so only the analyze action remains (SCRUM-219)", () => {
    const markup = render();

    expect(markup).not.toContain(">적용<");
    expect(markup).not.toContain("바로 지도에 보여 드려요");
    expect(markup).toContain(">분석하기<");
    expect(markup).not.toContain("이 조건으로 지도 보기");
    expect(markup).not.toContain('disabled=""');
  });
});

describe("서울시 주소만 검색", () => {
  it("서울 밖 후보는 빼고, 몇 건 뺐는지 알려 준다", () => {
    const { seoul, outsideCount } = splitSeoulCandidates([
      { address: "서울 마포구 양화로 160" },
      { address: "경기 성남시 분당구 판교역로 166" },
      { address: "부산 해운대구 해운대해변로 264" },
    ]);
    expect(seoul.map((item) => item.address)).toEqual(["서울 마포구 양화로 160"]);
    expect(outsideCount).toBe(2);
  });

  it("모두 서울 밖이면 목록이 비고 서울 주소만 찾을 수 있다고 안내한다", () => {
    expect(splitSeoulCandidates([{ address: "경기 수원시 팔달구 효원로 241" }])).toEqual({
      seoul: [],
      outsideCount: 1,
    });
    expect(SEOUL_ONLY_MESSAGE).toContain("서울시 주소만 검색할 수 있어요");
  });
});
