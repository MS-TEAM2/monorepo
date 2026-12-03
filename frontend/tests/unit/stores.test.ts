import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api/errors";
import { clusterPoints } from "@/lib/cluster";
import { dongBoundary, isInsideBoundary } from "@/lib/dong-boundary";
import { NEIGHBORHOODS } from "@/lib/mock/startup/data";
import { sampleStores } from "@/lib/mock/stores";
import { CATEGORY_IDS } from "@/lib/routes";

const CENTER = { lat: 37.5571, lng: 126.9245 };

describe("A05 예시 응답", () => {
  it("반경 안의 매장만 가까운 순으로 돌려준다", () => {
    const list = sampleStores(CENTER.lat, CENTER.lng, 500, ["cafe", "korean"], 1000);
    const open = list.items.filter((store) => store.status === "open");
    expect(open.length).toBeGreaterThan(0);
    expect(list.items.every((store) => store.distance_m <= 500)).toBe(true);
    const distances = open.map((store) => store.distance_m);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(new Set(list.items.map((store) => store.category_id))).toEqual(new Set(["cafe", "korean"]));
  });

  it("같은 조건이면 같은 결과다", () => {
    expect(sampleStores(CENTER.lat, CENTER.lng, 300, ["cafe"], 1000)).toEqual(
      sampleStores(CENTER.lat, CENTER.lng, 300, ["cafe"], 1000),
    );
  });

  it("limit 을 넘으면 잘라서 truncated 와 전체 건수를 준다", () => {
    const list = sampleStores(CENTER.lat, CENTER.lng, 1000, ["korean", "cafe", "pub_chicken"], 100);
    expect(list.returned).toBe(100);
    expect(list.items.filter((store) => store.status === "open")).toHaveLength(100);
    expect(list.total).toBeGreaterThan(100);
    expect(list.truncated).toBe(true);
    expect(list.category_counts.reduce((sum, c) => sum + c.count, 0)).toBe(list.total);
  });

  it("조회한 업종은 0건이어도 category_counts 에 넣는다", () => {
    const list = sampleStores(CENTER.lat, CENTER.lng, 150, ["bakery", "cafe"], 1000);
    expect(list.category_counts.map((c) => c.category_id)).toEqual(["bakery", "cafe"]);
  });
});

describe("A05 예시 응답: 폐업 매장 (SCRUM-294·299)", () => {
  const GONGDEOK = NEIGHBORHOODS[0]!;

  it("폐업이 5건 이상이면 closed_1y 는 exact 이고 영업 중 매장 뒤에 폐업 매장이 온다", () => {
    const list = sampleStores(CENTER.lat, CENTER.lng, 500, ["cafe", "korean"], 1000);
    expect(list.closed_1y.status).toBe("exact");
    const statuses = list.items.map((store) => store.status);
    const firstClosed = statuses.indexOf("closed");
    expect(firstClosed).toBeGreaterThan(0);
    expect(statuses.slice(firstClosed).every((status) => status === "closed")).toBe(true);
    expect(statuses.slice(0, firstClosed).every((status) => status === "open")).toBe(true);
    expect(list.items.filter((store) => store.status === "closed")).toHaveLength(list.closed_1y.count!);
  });

  it("폐업 매장은 폐업일이 최근 1년 안이고 영업 중 매장은 closed_on 이 null 이다", () => {
    const list = sampleStores(CENTER.lat, CENTER.lng, 500, ["cafe"], 1000);
    for (const store of list.items) {
      if (store.status === "open") {
        expect(store.closed_on).toBeNull();
        continue;
      }
      expect(store.closed_on! > "2025-11-22").toBe(true);
      expect(store.closed_on! <= list.base_date!).toBe(true);
    }
  });

  it("total·returned·category_counts 는 영업 중 매장만 센다", () => {
    const list = sampleStores(CENTER.lat, CENTER.lng, 500, ["cafe", "korean"], 1000);
    const open = list.items.filter((store) => store.status === "open");
    expect(list.total).toBe(open.length);
    expect(list.returned).toBe(open.length);
    expect(list.category_counts.reduce((sum, c) => sum + c.count, 0)).toBe(list.total);
  });

  it("폐업이 5건 미만이면 masked 로 알리고 폐업 매장은 넣지 않는다", () => {
    const list = sampleStores(CENTER.lat, CENTER.lng, 150, ["bakery"], 1000);
    expect(list.closed_1y).toEqual({ status: "masked", count: null, display: "5건 미만" });
    expect(list.items.some((store) => store.status === "closed")).toBe(false);
  });

  it("개업 수는 조회 범위의 영업 중 매장 수에서 어림잡고 5건 미만이면 masked 다 (SCRUM-335)", () => {
    const wide = sampleStores(CENTER.lat, CENTER.lng, 1000, ["cafe", "korean"], 1000);
    expect(wide.opened_1y.status).toBe("exact");
    expect(wide.opened_1y.count).toBe(Math.round(wide.total * 0.15));
    const narrow = sampleStores(CENTER.lat, CENTER.lng, 150, ["bakery"], 1000);
    expect(narrow.opened_1y).toEqual({ status: "masked", count: null, display: "5건 미만" });
  });

  it("영업 중 매장이 limit 으로 잘려도 폐업 매장은 밀리지 않는다", () => {
    const list = sampleStores(CENTER.lat, CENTER.lng, 1000, ["korean", "cafe", "pub_chicken"], 10);
    expect(list.returned).toBe(10);
    expect(list.items.filter((store) => store.status === "closed")).toHaveLength(list.closed_1y.count!);
  });

  it("폐업 매장은 최대 500건까지만 준다", () => {
    const list = sampleStores(CENTER.lat, CENTER.lng, 1000, [...CATEGORY_IDS], 1000);
    expect(list.items.filter((store) => store.status === "closed").length).toBeLessThanOrEqual(500);
  });

  it("영업 중 매장은 폐업 매장을 더해도 이전과 같은 조건에서 같다", () => {
    const first = sampleStores(CENTER.lat, CENTER.lng, 300, ["cafe"], 1000);
    const second = sampleStores(CENTER.lat, CENTER.lng, 300, ["cafe"], 1000);
    expect(second).toEqual(first);
  });

  it("dong_code 로 조회하면 반경을 무시하고 그 행정동 경계 안 매장만 준다", () => {
    const boundary = dongBoundary(GONGDEOK.dongCode)!;
    const list = sampleStores(GONGDEOK.lat, GONGDEOK.lng, 150, ["cafe", "korean"], 1000, GONGDEOK.dongCode);
    expect(list.items.length).toBeGreaterThan(0);
    expect(list.items.every((store) => isInsideBoundary(store, boundary))).toBe(true);
    const radius = sampleStores(GONGDEOK.lat, GONGDEOK.lng, 150, ["cafe", "korean"], 1000);
    expect(list.total).toBeGreaterThan(radius.total);
  });

  it("경계가 없는 행정동 코드는 404 not_found 다", () => {
    expect(() => sampleStores(CENTER.lat, CENTER.lng, 500, ["cafe"], 1000, "99999999")).toThrowError(ApiError);
    try {
      sampleStores(CENTER.lat, CENTER.lng, 500, ["cafe"], 1000, "99999999");
    } catch (error) {
      expect((error as ApiError).status).toBe(404);
    }
  });
});

describe("묶음 표시", () => {
  it("같은 칸의 점은 하나로 묶고 평균 위치에 둔다", () => {
    const clusters = clusterPoints(
      [
        { x: 10, y: 10, item: "a" },
        { x: 20, y: 30, item: "b" },
        { x: 200, y: 200, item: "c" },
      ],
      56,
    );
    expect(clusters).toHaveLength(2);
    expect(clusters[0]).toEqual({ x: 15, y: 20, items: ["a", "b"] });
    expect(clusters[1]).toEqual({ x: 200, y: 200, items: ["c"] });
  });

  it("점이 없으면 묶음도 없다", () => {
    expect(clusterPoints([])).toEqual([]);
  });
});
