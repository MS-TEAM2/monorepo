import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ExploreMapView } from "@/components/screens/explore-map-view";
import type { MapLayers } from "@/lib/entry-draft";
import { CATEGORIES, INITIAL_PIN, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import type { Category, Neighborhood } from "@/lib/mock/startup/types";
import type { SessionStorageLike } from "@/lib/session";
import {
  clearSelection,
  loadSelection,
  parseSelection,
  SELECTION_STORAGE_KEY,
  saveSelection,
} from "@/lib/startup-selection";

function memoryStorage(): SessionStorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const selection = { dongCode: "1168064000", categoryId: "cafe", radiusM: 300 as const, pin: { x: 120, y: 80 } };

describe("지도 업종 복수 선택 보관 (specs/area-map R3)", () => {
  it("고른 업종 목록을 함께 저장하고 되살린다. 예전 저장값에는 없어도 된다", () => {
    const storage = memoryStorage();
    saveSelection({ ...selection, categoryIds: ["cafe", "korean"] }, { storage });
    expect(loadSelection({ storage })?.categoryIds).toEqual(["cafe", "korean"]);
    expect(parseSelection(JSON.stringify(selection))?.categoryIds).toBeUndefined();
  });

  it("지도에서 고른 행정동 이름을 함께 저장하고 되살린다 (SCRUM-219)", () => {
    const storage = memoryStorage();
    saveSelection({ ...selection, dongName: "효창동", guName: "용산구" }, { storage });
    expect(loadSelection({ storage })).toMatchObject({ dongName: "효창동", guName: "용산구" });
    expect(parseSelection(JSON.stringify(selection))?.dongName).toBeUndefined();
  });
});

describe("지도에서 고른 행정동 이름 보관 (SCRUM-219)", () => {
  it("A04 로 찾은 동·구 이름을 함께 저장하고 되살린다. 예전 저장값에는 없어도 된다", () => {
    const storage = memoryStorage();
    saveSelection({ ...selection, dongName: "효창동", guName: "용산구" }, { storage });
    expect(loadSelection({ storage })).toMatchObject({ dongName: "효창동", guName: "용산구" });
    expect(parseSelection(JSON.stringify(selection))?.dongName).toBeUndefined();
  });

  it("동·구 이름 중 하나만 있으면 쓰지 않는다", () => {
    expect(parseSelection(JSON.stringify({ ...selection, dongName: "효창동" }))?.dongName).toBeUndefined();
  });

  it("고른 위치의 주소도 저장하고 되살린다. 빈 값이나 예전 저장값은 없는 것으로 본다 (SCRUM-94)", () => {
    const storage = memoryStorage();
    saveSelection({ ...selection, address: "서울 마포구 마포대로 92" }, { storage });
    expect(loadSelection({ storage })?.address).toBe("서울 마포구 마포대로 92");
    expect(parseSelection(JSON.stringify({ ...selection, address: "" }))?.address).toBeUndefined();
    expect(parseSelection(JSON.stringify(selection))?.address).toBeUndefined();
  });

  it("검색으로 고른 관심 상권 이름도 저장하고 되살린다 (SCRUM-94)", () => {
    const storage = memoryStorage();
    saveSelection({ ...selection, label: "하루필름 연남점" }, { storage });
    expect(loadSelection({ storage })?.label).toBe("하루필름 연남점");
    expect(parseSelection(JSON.stringify({ ...selection, label: "" }))?.label).toBeUndefined();
  });
});

describe("시안 화면 선택값 보관 (Notion 기획서 2장: 로그인 후 위치·반경·업종 복귀)", () => {
  it("저장한 동네·업종·반경·핀을 그대로 되살린다", () => {
    const storage = memoryStorage();
    saveSelection(selection, { storage });
    expect(loadSelection({ storage })).toEqual(selection);
  });

  it("지우면 기본 선택값으로 시작한다", () => {
    const storage = memoryStorage();
    saveSelection(selection, { storage });
    clearSelection({ storage });
    expect(loadSelection({ storage })).toBeNull();
  });

  it("모양이 다르거나 없는 반경이면 쓰지 않는다", () => {
    expect(parseSelection("not json")).toBeNull();
    expect(parseSelection(JSON.stringify({ ...selection, radiusM: 700 }))).toBeNull();
    expect(parseSelection(JSON.stringify({ ...selection, pin: { x: "1", y: 2 } }))).toBeNull();
    expect(parseSelection(JSON.stringify({ ...selection, dongCode: 1 }))).toBeNull();
  });

  it("저장소를 못 쓰는 환경에서도 오류 없이 기본값으로 동작한다", () => {
    const broken: SessionStorageLike = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => saveSelection(selection, { storage: broken })).not.toThrow();
    expect(loadSelection({ storage: broken })).toBeNull();
    expect(() => clearSelection({ storage: broken })).not.toThrow();
  });

  it("탭 저장소 키 하나만 쓴다", () => {
    const storage = memoryStorage();
    saveSelection(selection, { storage });
    expect(storage.getItem(SELECTION_STORAGE_KEY)).not.toBeNull();
  });
});

describe("S03 상권 요약 잠금 (Notion 기획서 S03)", () => {
  const neighborhood = NEIGHBORHOODS[0] as Neighborhood;
  const category = CATEGORIES[0] as Category;
  const render = (dongLocked: boolean, layers?: MapLayers, categories?: Category[], area: "radius" | "dong" = "dong") =>
    renderToStaticMarkup(
      createElement(ExploreMapView, {
        neighborhood,
        category,
        radiusM: 500,
        pinCenter: INITIAL_PIN,
        onMovePin: () => {},
        onReset: () => {},
        onGoDiagnose: () => {},
        onGoContract: () => {},
        dongLocked,
        onLogin: () => {},
        layers,
        categories,
        area,
      }),
    );

  it("업종을 여러 개 고르면 칩 없이 합계를 보여 주고, 행정동은 업종별 표로 본다(A07)", () => {
    const picked = [CATEGORIES[0] as Category, CATEGORIES[1] as Category];
    const markup = render(false, undefined, picked);
    expect(markup).toContain(`${picked[0]!.label} 외 1 상권 요약`);
    // 결과 안에는 업종 칩을 다시 두지 않는다. 반경은 고른 업종 합계다
    expect(markup).not.toContain(`aria-label="분석 업종"`);
    expect(markup).toContain("영업 매장");
    expect(markup).toContain(`인허가 기준 · ${picked[0]!.label} 외 1`);
    // 업종 칩은 없다. 서버 렌더링에는 API 응답이 없으므로 분기 없이 동 이름·업종만 적고 불러오는 중으로 둔다
    expect(markup).not.toContain(`집계 업종"`);
    expect(markup).toMatch(new RegExp(`\\S+동 집계 · ${picked[0]!.label} 외 1`));
    expect(markup).toContain("이 동네 집계를 불러오는 중이에요");
    // 집계 이름은 `행정동 집계`가 아니라 그 동 이름으로 적는다
    expect(markup).not.toContain("행정동 집계");
    // 행정동 기준이면 반경 매장 수는 펼쳐 볼 수도 없다
    expect(markup).not.toContain("반경 500m 매장 수도 보기");
  });

  it("업종을 고르지 않았으면(전체) 9종 합계를 보이고, 업종별 표는 5줄만 보인 뒤 더보기로 펼친다", () => {
    const markup = render(false, undefined, [], "radius");
    const row = (c: Category) => new RegExp(`aria-label="${c.label}(으로|로) 진단하기"`);
    expect(markup).toContain("인허가 기준 · 전체");
    for (const c of CATEGORIES.slice(0, 5)) expect(markup).toMatch(row(c));
    for (const c of CATEGORIES.slice(5)) expect(markup).not.toMatch(row(c));
    expect(markup).toContain(`더보기 (${CATEGORIES.length - 5}개 더)`);
    // 5개 이하면 더보기가 없다
    expect(render(false, undefined, CATEGORIES.slice(0, 5), "radius")).not.toContain("더보기");
  });

  it("업종을 하나만 고르면 그 업종 하나의 행정동 집계를 보여 준다", () => {
    const picked = [CATEGORIES[2] as Category];
    const markup = render(false, undefined, picked);
    expect(markup).toContain("영업 동일업종");
    expect(markup).not.toContain("업종별 매장 수");
    expect(markup).toMatch(new RegExp(`\\S+동 집계 · ${picked[0]!.label}`));
  });

  it("1년 개업은 업종을 몇 개 골랐든(전체 포함) 합산 숫자를 보이고 '업종 1개 선택 시' 안내는 없다 (A07 합산)", () => {
    const two = [CATEGORIES[0] as Category, CATEGORIES[1] as Category];
    for (const markup of [
      render(false),
      render(false, undefined, two),
      render(false, undefined, [CATEGORIES[0] as Category]),
    ]) {
      expect(markup).toContain("1년 개업");
      expect(markup).not.toContain("업종 1개 선택 시");
    }
  });

  it("조건을 고르기 전에는 바탕 지도만 보여 주고 지역·반경·요약을 그리지 않는다", () => {
    const markup = render(true, { pin: false, radius: false, stores: false, summary: false });
    expect(markup).toContain("상권 탐색 지도");
    expect(markup).not.toContain(neighborhood.name);
    expect(markup).not.toContain(neighborhood.mapStyle.station.name);
    expect(markup).not.toContain("매장 목록");
    expect(markup).not.toContain("상권 요약");
  });

  it("적용만 하면 매장은 그리고 왼쪽 아래 상권 요약은 분석하기 전까지 숨긴다", () => {
    const markup = render(true, { pin: true, radius: true, stores: true, summary: false });
    expect(markup).toContain("매장 목록");
    // 초기화는 핀을 옮기지 않아도 늘 보인다. 누르면 조건을 모두 지운다
    expect(markup).toContain("초기화");
    expect(markup).not.toContain("상권 요약");
  });

  it("조건을 고른 뒤에도 지도 위에 지역·반경 버튼을 따로 두지 않는다 (시작 선택 패널이 보여 준다)", () => {
    const markup = render(true);
    expect(markup).toContain("매장 목록");
    expect(markup).not.toContain("조건 변경");
    expect(markup).not.toContain(">150m<");
  });

  it("업종을 여러 개 고르면 반경 매장 수 아래에 업종별 표를 두고, 행을 누르면 그 업종으로 진단한다", () => {
    const picked = [CATEGORIES[0] as Category, CATEGORIES[1] as Category];
    const markup = render(false, undefined, picked, "radius");
    expect(markup).toContain("반경 500m 업종별 매장 수");
    for (const c of picked) expect(markup).toContain(`aria-label="${c.label}으로 진단하기"`);
    // 업종이 하나면 표 없이 카드만
    expect(render(false, undefined, [picked[0]!], "radius")).not.toContain("업종별 매장 수");
  });

  it("반경 기준이면 반경 매장 수만 보이고, 행정동 지표는 펼쳐 볼 수도 없다", () => {
    const markup = render(false, undefined, undefined, "radius");
    expect(markup).toContain('aria-label="반경 500m 매장 수"');
    expect(markup).not.toMatch(/\S+동 상권 지표도 보기/);
    expect(markup).not.toContain("이 동네 집계를 불러오는 중이에요");
  });

  it("행정동 기준이면 동 안 매장 수와 상권 지표만 보이고, 반경 매장 수는 펼쳐 볼 수도 없다", () => {
    const markup = render(false);
    expect(markup).toMatch(/aria-label="\S+동 안 매장 수"/);
    expect(markup).toContain("이 동네 집계를 불러오는 중이에요");
    expect(markup).not.toContain("반경 500m 매장 수도 보기");
    expect(markup).not.toContain('aria-label="반경 500m 매장 수"');
  });

  it("로그인 전에 행정동 기준을 골라도 동 안 매장 수는 보이고, 상권 지표만 잠근다", () => {
    const markup = render(true);
    expect(markup).toMatch(/aria-label="\S+동 안 매장 수"/);
    expect(markup).toContain("로그인하고 보기");
    // 잠금 안내 문장에도 이 낱말이 있으므로 값이 붙는 모양만 확인한다
    expect(markup).not.toContain("유동인구 ");
    expect(markup).not.toContain("추정매출 ");
    // 매장 수는 로그인 전에도 보인다
    expect(markup).toContain("1년 개업");
  });

  it("로그인하면 잠금 안내 대신 행정동 집계 자리를 보여 준다 (응답 전에는 불러오는 중)", () => {
    const markup = render(false);
    expect(markup).toContain("이 동네 집계를 불러오는 중이에요");
    expect(markup).not.toContain("로그인하고 보기");
  });
});
