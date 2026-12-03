import { describe, expect, it } from "vitest";

import {
  APP_LABEL_ZOOM,
  closedIconHtml,
  clusterBubbleHtml,
  clusterCellForZoom,
  LABEL_ZOOM,
  myLocationHtml,
  planStoreMarkers,
  shouldListCluster,
  singleStoreMode,
  storeIconHtml,
  storeLabelHtml,
  zoomAfterClusterClick,
} from "@/lib/store-markers";

describe("확대 단계별 매장 마커 (SCRUM-106)", () => {
  it("멀리 볼수록 크게 묶는다", () => {
    expect(clusterCellForZoom(13)).toBeGreaterThan(clusterCellForZoom(15));
    expect(clusterCellForZoom(15)).toBeGreaterThan(clusterCellForZoom(18));
  });

  it("웹도 배율과 상관없이 혼자 있는 매장에 상호명을 보여 준다", () => {
    expect(singleStoreMode(LABEL_ZOOM - 1)).toBe("label");
    expect(singleStoreMode(LABEL_ZOOM)).toBe("label");
    expect(singleStoreMode(19)).toBe("label");
  });

  type S = { id: string; name: string };
  const at = (id: string, x: number, y: number, group: "inside" | "outside" | "closed" = "inside") => ({
    x,
    y,
    group,
    item: { id, name: `매장${id} 연남동점` } satisfies S,
  });
  const name = (s: S) => s.name;

  it("상호명 단계에서는 묶이지 않은 영업 매장을 겹쳐도 모두 상호명으로 한꺼번에 보여 준다", () => {
    // 칸 너비(말풍선 폭 이상) 밖으로 떨어진 매장은 모두 상호명이다
    const plans = planStoreMarkers([at("a", 10, 10), at("b", 200, 10), at("c", 400, 10)], LABEL_ZOOM, name);
    expect(plans.map((p) => p.kind)).toEqual(["label", "label", "label"]);
  });

  it("고른 매장은 맨 뒤에 둬 다른 마커 위에 그린다", () => {
    const plans = planStoreMarkers([at("a", 10, 10), at("b", 200, 10)], LABEL_ZOOM, name, (s) => s.id === "a");
    const last = plans.at(-1);
    expect(last && "item" in last ? last.item.id : null).toBe("a");
  });

  it("반경 밖 영업 매장도 상호명을 보여 준다(흐린 말풍선)", () => {
    const plans = planStoreMarkers([at("a", 10, 10, "outside")], LABEL_ZOOM, name);
    expect(plans).toMatchObject([{ kind: "label", group: "outside" }]);
  });

  it("낮은 배율에서도 묶이지 않은 영업 매장은 상호명, 폐업은 아이콘이다", () => {
    const plans = planStoreMarkers(
      [at("a", 10, 10), at("b", 300, 10, "outside"), at("c", 600, 10, "closed")],
      13,
      name,
    );
    expect(plans.map((p) => p.kind)).toEqual(["label", "label", "icon"]);
  });

  it("폐업 매장도 영업 매장과 따로 묶고, 상호명을 달지 않는다", () => {
    const plans = planStoreMarkers(
      [at("a", 5, 5), at("b", 6, 6, "closed"), at("c", 7, 7, "closed"), at("d", 900, 900, "closed")],
      LABEL_ZOOM,
      name,
    );
    expect(plans.find((p) => p.kind === "cluster")).toMatchObject({
      group: "closed",
      items: [{ id: "b" }, { id: "c" }],
    });
    expect(plans.filter((p) => p.group === "closed" && p.kind !== "cluster")).toMatchObject([{ kind: "icon" }]);
  });

  it("반경 안·밖은 따로 묶어 숫자가 섞이지 않는다", () => {
    const plans = planStoreMarkers(
      [at("a", 5, 5), at("b", 6, 6), at("c", 7, 7, "outside"), at("d", 8, 8, "outside"), at("e", 9, 9, "outside")],
      15,
      name,
    );
    const counts = plans.flatMap((p) => (p.kind === "cluster" ? [`${p.group}:${p.items.length}`] : []));
    expect(counts.sort()).toEqual(["inside:2", "outside:3"]);
  });

  it("묶음을 누르면 두 단계 확대하고 최대 확대는 넘지 않는다", () => {
    expect(zoomAfterClusterClick(15)).toBe(17);
    expect(zoomAfterClusterClick(20)).toBe(21);
  });

  it("묶음 원에 점포 수를 적고 수에 따라 크기를 바꾼다", () => {
    expect(clusterBubbleHtml(7, true)).toContain(">7</div>");
    expect(clusterBubbleHtml(7, true)).toContain("size-9");
    expect(clusterBubbleHtml(42, true)).toContain("size-11");
    expect(clusterBubbleHtml(448, true)).toContain("size-14");
  });

  it("앱에서는 묶음 원을 28·32·36px 로 줄이고 반경 밖은 한 단계 작게 그린다 (SCRUM-238)", () => {
    expect(clusterBubbleHtml(7, true, true)).toContain("size-7");
    expect(clusterBubbleHtml(42, true, true)).toContain("size-8");
    expect(clusterBubbleHtml(50, true, true)).toContain("size-9");
    expect(clusterBubbleHtml(7, false, true)).toContain("size-6");
  });

  it("앱에서는 묶음 칸을 더 크게 잡아 원이 덜 쪼개진다 (SCRUM-238)", () => {
    for (const zoom of [13, 15, 17, 18]) {
      expect(clusterCellForZoom(zoom, true)).toBeGreaterThan(clusterCellForZoom(zoom));
    }
  });

  it("반경 안 묶음은 시안 주황, 밖은 흐린 색, 폐업 묶음은 회색이다", () => {
    expect(clusterBubbleHtml(3, true)).toContain("bg-brand-light");
    expect(clusterBubbleHtml(3, false)).toContain("bg-map-store-out");
    expect(clusterBubbleHtml(3, "closed")).toContain("bg-map-closed-stroke");
    expect(clusterBubbleHtml(3, "closed", true)).toContain("bg-map-closed-stroke");
  });

  it("상호명 말풍선은 이름을 이스케이프하고 고른 매장을 강조한다", () => {
    const store = { name: `<b>"키쏘"&커피</b>`, categoryLabel: "카페" };
    const html = storeLabelHtml(store, { inside: true, selected: false });
    expect(html).not.toContain("<b>");
    expect(html).toContain("&#60;b&#62;&#34;키쏘&#34;&#38;커피&#60;/b&#62;");
    expect(html).toContain("border-brand-light");
    expect(storeLabelHtml(store, { inside: true, selected: true })).toContain("bg-primary");
  });

  it("영업은 동그란 상가 아이콘, 폐업은 이름 없는 회색 네모라 모양부터 다르다", () => {
    const open = storeIconHtml({ inside: true, selected: false });
    const closed = closedIconHtml({ inside: true });
    expect(open).toContain("rounded-full");
    expect(open).toContain("border-brand-light");
    expect(closed).toContain("rounded-[7px]");
    expect(closed).toContain("bg-map-closed-stroke");
    expect(closed).not.toContain("title=");
    expect(storeIconHtml({ inside: true, selected: true })).toContain("bg-primary");
  });

  it("내 위치는 파란 점이 깜빡이고 고리가 퍼진다 (동작 줄이기면 멈춘다)", () => {
    const html = myLocationHtml();
    expect(html).toContain("bg-map-me");
    expect(html).toContain("motion-safe:animate-[me-blink");
    expect(html).toContain("motion-safe:animate-[me-ring");
  });
});

describe("앱(웹뷰) 매장 표시", () => {
  const at = (id: string, x: number, y: number) => ({
    x,
    y,
    item: { id, name: `${id} 아주 긴 상호명 가게` },
    group: "inside" as const,
  });

  it("앱은 배율과 상관없이 혼자 있는 매장에 상호명을 보여 주고, 웹은 그대로다", () => {
    expect(singleStoreMode(APP_LABEL_ZOOM, true)).toBe("label");
    expect(singleStoreMode(10, true)).toBe("label");
    expect(singleStoreMode(APP_LABEL_ZOOM)).toBe("label");
  });

  it("앱: 낮은 배율에서도 혼자 있는 매장은 상호명, 겹친 매장은 묶음이다", () => {
    const plans = planStoreMarkers(
      [at("a", 0, 0), at("b", 100, 0), at("c", 500, 0)],
      12,
      (s) => s.name,
      () => false,
      true,
    );
    expect(plans.map((p) => p.kind).sort()).toEqual(["cluster", "label"]);
  });

  it("앱: 마커만 남는 일이 없다(폐업 제외)", () => {
    const pts = Array.from({ length: 12 }, (_, i) => at(`s${i}`, (i % 4) * 130, Math.floor(i / 4) * 90));
    for (const zoom of [11, 14, 17, 20]) {
      const plans = planStoreMarkers(
        pts,
        zoom,
        (s) => s.name,
        () => false,
        true,
      );
      expect(plans.some((p) => p.kind === "icon")).toBe(false);
    }
  });

  it("웹·앱 모두 상가 아이콘을 그린다", () => {
    expect(storeIconHtml({ inside: true, selected: false, app: true })).toContain("<svg");
    expect(storeIconHtml({ inside: true, selected: false })).toContain("<svg");
  });

  it("앱 마커는 opacity·그림자를 쓰지 않는다 (지도를 움직일 때 끊김·깜빡임 방지)", () => {
    const store = { name: "가게", categoryLabel: "한식" };
    const htmls = [
      clusterBubbleHtml(3, true, true),
      clusterBubbleHtml(3, false, true),
      clusterBubbleHtml(3, "closed", true),
      storeIconHtml({ inside: false, selected: false, app: true }),
      storeIconHtml({ inside: true, selected: true, app: true }),
      storeLabelHtml(store, { inside: false, selected: false, app: true }),
      closedIconHtml({ inside: true, app: true }),
      closedIconHtml({ inside: false, selected: true, app: true }),
    ];
    for (const html of htmls) {
      expect(html).not.toMatch(/\bopacity-|shadow-|ring-/);
    }
  });
});

describe("풀리지 않는 묶음", () => {
  const far = [
    { lat: 37.5, lng: 127 },
    { lat: 37.501, lng: 127.001 },
  ];
  it("최대 확대이거나 같은 자리면 목록 창, 아니면 확대", () => {
    expect(shouldListCluster(21, far)).toBe(true);
    expect(shouldListCluster(18, [far[0]!, { lat: 37.500001, lng: 127.000001 }])).toBe(true);
    expect(shouldListCluster(18, far)).toBe(false);
  });
});

describe("업종별 말풍선 아이콘", () => {
  const base = { name: "가게", categoryLabel: "x" };
  const ids = ["korean", "chinese", "japanese", "western", "bakery", "fastfood", "snack", "pub_chicken", "cafe"];

  it("업종 9종이 서로 다른 아이콘을 쓴다 (웹·앱)", () => {
    for (const app of [false, true]) {
      const htmls = ids.map((categoryId) =>
        storeLabelHtml({ ...base, categoryId }, { inside: true, selected: false, app }),
      );
      for (const [i, id] of ids.entries()) expect(htmls[i]).toContain(`data-category-icon="${id}"`);
      expect(new Set(htmls).size).toBe(ids.length);
    }
  });

  it("업종을 모르면 기존 상가 아이콘으로 그린다", () => {
    expect(storeLabelHtml(base, { inside: true, selected: false })).not.toContain("data-category-icon");
    expect(storeLabelHtml({ ...base, categoryId: "unknown" }, { inside: true, selected: false })).not.toContain(
      "data-category-icon",
    );
  });
});
