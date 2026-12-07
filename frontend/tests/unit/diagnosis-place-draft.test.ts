import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AreaSearchStep } from "@/components/screens/entry-modal";
import {
  isPlaceDraftChanged,
  placeDraftFrom,
  selectionFromPlaceDraft,
  type PlaceDraft,
} from "@/lib/diagnosis-place-draft";
import { resolvePickedArea } from "@/lib/map-region";
import { CATEGORIES, INITIAL_PIN, NEIGHBORHOODS } from "@/lib/mock/startup/data";

const GONGDEOK = NEIGHBORHOODS[0]!;
const YEONNAM = NEIGHBORHOODS[1]!;
const [KOREAN, CHINESE, BAKERY] = [CATEGORIES[0]!, CATEGORIES[1]!, CATEGORIES.find((c) => c.label === "제과점")!];

const CURRENT = {
  neighborhood: GONGDEOK,
  pinCenter: INITIAL_PIN,
  radiusM: 500 as const,
  category: BAKERY,
  categories: [BAKERY],
};

describe("진단 입력 `변경` 창의 조건", () => {
  it("창을 열면 지금 선택값으로 시작하고, 아무것도 안 바꾸면 바뀐 것이 없다", () => {
    const draft = placeDraftFrom(CURRENT);
    expect(draft).toEqual({ neighborhood: GONGDEOK, pin: INITIAL_PIN, radiusM: 500, category: BAKERY });
    expect(isPlaceDraftChanged(draft, CURRENT)).toBe(false);
  });

  it("상권·반경·업종·핀 중 하나라도 바꾸면 바뀐 것으로 본다", () => {
    const draft = placeDraftFrom(CURRENT);
    const changes: PlaceDraft[] = [
      { ...draft, neighborhood: YEONNAM },
      { ...draft, neighborhood: { ...GONGDEOK, pinAddress: "서울 마포구 마포대로 92" } },
      { ...draft, pin: { x: INITIAL_PIN.x + 10, y: INITIAL_PIN.y } },
      { ...draft, radiusM: 1000 },
      { ...draft, category: KOREAN },
    ];
    for (const changed of changes) expect(isPlaceDraftChanged(changed, CURRENT)).toBe(true);
  });

  it("업종을 바꾸면 지도 업종도 그 1개로 맞춰 진단 업종이 된다", () => {
    const next = selectionFromPlaceDraft({ ...placeDraftFrom(CURRENT), category: KOREAN }, CURRENT);
    expect(next.categories).toEqual([KOREAN]);
  });

  it("업종을 그대로 두면 지도 업종(전체·여러 개)을 바꾸지 않는다", () => {
    const all = { ...CURRENT, categories: [] };
    expect(selectionFromPlaceDraft({ ...placeDraftFrom(all), radiusM: 1000 }, all).categories).toEqual([]);
    const many = { ...CURRENT, categories: [KOREAN, CHINESE] };
    expect(selectionFromPlaceDraft(placeDraftFrom(many), many).categories).toEqual([KOREAN, CHINESE]);
  });

  it("지도 업종이 다른 업종 1개뿐이면 진단 업종이 바뀌지 않도록 진단 업종으로 맞춘다", () => {
    const mismatch = { ...CURRENT, categories: [KOREAN] };
    expect(selectionFromPlaceDraft(placeDraftFrom(mismatch), mismatch).categories).toEqual([BAKERY]);
  });

  it("고른 상권·반경·핀을 그대로 넘긴다", () => {
    const next = selectionFromPlaceDraft(
      { neighborhood: YEONNAM, pin: { x: 1, y: 2 }, radiusM: 300, category: BAKERY },
      CURRENT,
    );
    expect(next).toMatchObject({ neighborhood: YEONNAM, pinCenter: { x: 1, y: 2 }, radiusM: 300 });
  });
});

describe("고른 위치를 관심 상권으로 확정", () => {
  const noAddress = async () => null;

  it("A04 가 찾으면 그 행정동 이름을 쓴다", async () => {
    const resolve = async () => ({ dong_code: "1117061000", dong_name: "효창동", gu_name: "용산구", supported: true });
    const result = await resolvePickedArea(GONGDEOK, INITIAL_PIN, { resolve, reverse: noAddress });
    expect(result.kind === "placed" && result.neighborhood.shortName).toBe("효창동");
  });

  it("서울 밖이면 outside", async () => {
    const resolve = async () => ({ dong_code: null, dong_name: null, gu_name: null, supported: false });
    expect(await resolvePickedArea(GONGDEOK, INITIAL_PIN, { resolve, reverse: noAddress })).toEqual({
      kind: "outside",
    });
  });

  it("A04 를 부르지 못해도 고른 주소·이름·좌표를 붙여 확정한다", async () => {
    const resolve = async () => {
      throw new Error("network");
    };
    const result = await resolvePickedArea(GONGDEOK, INITIAL_PIN, {
      resolve,
      reverse: noAddress,
      address: "서울 마포구 마포대로 92",
      label: "공덕역",
      coords: { lat: 37.54, lng: 126.95 },
    });
    expect(result).toEqual({
      kind: "placed",
      neighborhood: {
        ...GONGDEOK,
        pinAddress: "서울 마포구 마포대로 92",
        pinLabel: "공덕역",
        pinLat: 37.54,
        pinLng: 126.95,
      },
    });
  });
});

describe("조건 변경 창의 상권 선택", () => {
  const render = (mapPick: boolean) =>
    renderToStaticMarkup(
      createElement(AreaSearchStep, {
        selected: GONGDEOK,
        onSelect: () => {},
        onLocate: () => {},
        picking: false,
        onPickingChange: () => {},
        mapPick,
      }),
    );

  it("지도로 가지 않도록 `지도에서 선택`을 빼고 현재 위치·추천 상권으로 고른다", () => {
    const markup = render(false);
    expect(markup).not.toContain("지도에서 선택");
    expect(markup).not.toContain("지도를 길게 눌러도");
    expect(markup).toContain("현재 위치");
    expect(markup).toContain("추천 상권");
  });

  it("상권 지도 패널에서는 그대로 `지도에서 선택`이 있다", () => {
    expect(render(true)).toContain("지도에서 선택");
  });
});
