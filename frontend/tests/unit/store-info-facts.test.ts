import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { StoreFacts, type StoreInfo } from "@/components/explore/store-info-dialog";
import type { StationLine } from "@/lib/nearest-station";

/** 매장 정보 창의 항목 순서: 지하철역 줄이 4개 항목 위에 온다 (SCRUM-375) */

const html = (element: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(element).replaceAll("<!-- -->", "");

const ACTIVE: StoreInfo = {
  id: "store-1",
  status: "active",
  name: "예시 식당",
  categoryLabel: "한식",
  licenseYear: 2024,
  openedWithin1y: false,
  x: 0,
  y: 0,
  distM: 269,
  inside: true,
};

const CLOSED: StoreInfo = {
  id: "store-2",
  status: "closed_1y",
  name: "예O 식당",
  categoryLabel: "한식",
  closedOn: "2026-01-15",
  x: 0,
  y: 0,
  distM: 300,
  inside: false,
};

const STATION: StationLine = {
  label: "가좌역",
  detail: "477m · 도보 약 8분",
  text: "가좌역 · 477m · 도보 약 8분",
};

const render = (store: StoreInfo, stationLine: StationLine | null) =>
  html(createElement(StoreFacts, { store, radiusLabel: "500m", stationLine }));

describe("매장 정보 창 항목 순서", () => {
  it("영업 매장은 지하철역 줄이 4개 항목보다 먼저 나온다", () => {
    const markup = render(ACTIVE, STATION);
    const order = ["가까운 지하철역", "가좌역", "관심 상권 핀에서", "반경 500m", "인허가", "개업 시기"].map((text) =>
      markup.indexOf(text),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("역 줄에는 거리·도보 시간이 함께 나오고 역 줄은 전체 폭 한 줄이다", () => {
    const markup = render(ACTIVE, STATION);
    expect(markup).toContain("477m");
    expect(markup).toContain("도보 약 8분");
    expect(markup).toContain("col-span-2");
  });

  it("역 정보가 없으면 줄이 숨겨지고 나머지 4개 항목 순서는 그대로다", () => {
    const markup = render(ACTIVE, null);
    expect(markup).not.toContain("가까운 지하철역");
    const order = ["관심 상권 핀에서", "반경 500m", "인허가", "개업 시기"].map((text) => markup.indexOf(text));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("폐업 매장은 역 줄을 보이지 않고 폐업일을 보여 준다", () => {
    const markup = render(CLOSED, STATION);
    expect(markup).not.toContain("가까운 지하철역");
    expect(markup).not.toContain("가좌역");
    expect(markup).toContain("폐업일");
    expect(markup).not.toContain("인허가");
    expect(markup).not.toContain("개업 시기");
  });
});
