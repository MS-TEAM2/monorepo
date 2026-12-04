import { describe, expect, it, vi } from "vitest";

import type { AreaSummary, DongStats } from "@/lib/api/areas";
import type { StoreItem, StoreList } from "@/lib/api/stores";
import { categoryLabel } from "@/lib/categories";
import { loadMapStores, storeQueryFor, toDongView, toMapStats, toMapStore, toMapStores } from "@/lib/map-area-data";
import { latLngToMapPoint } from "@/lib/mock/startup/geo";

const ORIGIN = { lat: 37.5571, lng: 126.9245 };

function item(patch: Partial<StoreItem> = {}): StoreItem {
  return {
    id: "general:a-1",
    name: "예시 카페",
    category_id: "cafe",
    licensed_year: 2021,
    lat: ORIGIN.lat + 0.0005,
    lng: ORIGIN.lng + 0.0005,
    distance_m: 70,
    status: "open",
    closed_on: null,
    ...patch,
  };
}

function list(patch: Partial<StoreList> = {}): StoreList {
  return {
    total: 2,
    returned: 2,
    truncated: false,
    category_counts: [{ category_id: "cafe", count: 2 }],
    opened_1y: { status: "exact", count: 9, display: "9" },
    closed_1y: { status: "exact", count: 7, display: "7" },
    base_date: "2026-11-22",
    items: [item()],
    ...patch,
  };
}

const SUMMARY = {
  radius_stats: {
    radius_m: 500,
    same_category_count: 24,
    opened_1y: { status: "exact", count: 6, display: "6" },
    closed_1y: { status: "masked", count: null, display: "5건 미만" },
    base_date: "2026-11-22",
  },
} as AreaSummary;

describe("A05 매장 → 지도 매장 (SCRUM-294)", () => {
  it("영업 중 매장은 기준점 기준 지도 좌표와 업종 이름으로 바꾼다", () => {
    const store = toMapStore(item(), ORIGIN, "2026-11-22");
    expect(store).toMatchObject({ id: "general:a-1", status: "active", name: "예시 카페", categoryLabel: "카페" });
    expect(store).toMatchObject(latLngToMapPoint({ lat: ORIGIN.lat + 0.0005, lng: ORIGIN.lng + 0.0005 }, ORIGIN));
  });

  it("영업 매장은 가까운 지하철역(A42)을 찾도록 실제 좌표를 함께 가져간다", () => {
    expect(toMapStore(item(), ORIGIN, "2026-11-22")).toMatchObject({
      lat: ORIGIN.lat + 0.0005,
      lng: ORIGIN.lng + 0.0005,
    });
    // 폐업 매장은 위치만 공개하고 역 줄도 두지 않으므로 좌표를 따로 들고 가지 않는다
    const closed = toMapStore(item({ status: "closed", closed_on: "2026-08-20" }), ORIGIN, "2026-11-22");
    expect(closed).not.toHaveProperty("lat");
  });

  it("상호나 인허가 연도가 없으면 지어내지 않고 비워 둔다", () => {
    const store = toMapStore(item({ name: null, licensed_year: null }), ORIGIN, "2026-11-22");
    expect(store).toMatchObject({ name: "이름 없음", licenseYear: null, openedWithin1y: false });
  });

  it("기준일과 같은 해에 인허가한 매장만 최근 개업으로 근사한다", () => {
    expect(toMapStore(item({ licensed_year: 2026 }), ORIGIN, "2026-11-22")).toMatchObject({ openedWithin1y: true });
    expect(toMapStore(item({ licensed_year: 2025 }), ORIGIN, "2026-11-22")).toMatchObject({ openedWithin1y: false });
    expect(toMapStore(item({ licensed_year: 2026 }), ORIGIN, null)).toMatchObject({ openedWithin1y: false });
  });

  it("폐업 매장은 서버가 가린 상호와 업종, 폐업일을 그대로 가져간다", () => {
    const store = toMapStore(
      item({ status: "closed", closed_on: "2026-08-20", name: "김*천국", category_id: "cafe" }),
      ORIGIN,
      "2026-11-22",
    );
    expect(store).toMatchObject({
      id: "general:a-1",
      status: "closed_1y",
      name: "김*천국",
      categoryLabel: categoryLabel("cafe"),
      categoryId: "cafe",
      closedOn: "2026-08-20",
    });
  });

  it("영업 중과 폐업을 한 목록에서 둘 다 바꾼다", () => {
    const stores = toMapStores(
      list({ items: [item(), item({ id: "general:c-1", status: "closed", closed_on: "2026-08-20" })] }),
      ORIGIN,
    );
    expect(stores.map((store) => store.status)).toEqual(["active", "closed_1y"]);
  });
});

describe("지도 개수 (SCRUM-294)", () => {
  it("영업 중 수는 A05 total, 폐업 수는 A05 closed_1y 다", () => {
    const stats = toMapStats(list({ total: 1280 }), { openedSummary: SUMMARY, area: "radius" });
    expect(stats.activeCount).toBe(1280);
    expect(stats.closed1y).toEqual({ status: "exact", count: 7, display: "7" });
  });

  it("개업 수는 반경 탭에서 업종 수와 상관없이 합산 A07 값을 쓴다", () => {
    expect(toMapStats(list(), { openedSummary: SUMMARY, area: "radius" }).opened1y?.display).toBe("6");
    expect(toMapStats(list(), { openedSummary: null, area: "radius" }).opened1y).toBeNull();
  });

  it("개업 수는 행정동 탭에서 A05 값을 쓰고 반경 A07 값을 섞지 않는다 (SCRUM-335)", () => {
    expect(toMapStats(list(), { openedSummary: SUMMARY, area: "dong" }).opened1y).toEqual({
      status: "exact",
      count: 9,
      display: "9",
    });
    expect(toMapStats(list(), { openedSummary: null, area: "dong" }).opened1y?.display).toBe("9");
  });

  it("행정동 개업이 masked 나 unavailable 이어도 A05 표시 문구를 그대로 쓴다 (SCRUM-335)", () => {
    const masked = list({ opened_1y: { status: "masked", count: null, display: "5건 미만" } });
    expect(toMapStats(masked, { openedSummary: SUMMARY, area: "dong" }).opened1y?.display).toBe("5건 미만");
    const none = list({ opened_1y: { status: "unavailable", count: null, display: "자료 없음" } });
    expect(toMapStats(none, { openedSummary: SUMMARY, area: "dong" }).opened1y?.display).toBe("자료 없음");
  });

  it("폐업이 masked 나 unavailable 이어도 A05 표시 문구를 그대로 쓴다", () => {
    const masked = list({ closed_1y: { status: "masked", count: null, display: "5건 미만" } });
    expect(toMapStats(masked, { openedSummary: null, area: "radius" }).closed1y.display).toBe("5건 미만");
    const none = list({ closed_1y: { status: "unavailable", count: null, display: "자료 없음" } });
    expect(toMapStats(none, { openedSummary: null, area: "radius" }).closed1y.display).toBe("자료 없음");
  });
});

describe("A05 요청과 불러오기 (SCRUM-294)", () => {
  it("반경 탭은 dong_code 없이 반경으로 조회한다", () => {
    expect(storeQueryFor(ORIGIN, ["cafe"], { kind: "radius", radiusM: 300 })).toEqual({
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      radius: 300,
      categories: ["cafe"],
    });
  });

  it("행정동 탭은 dong_code 를 함께 넘긴다", () => {
    expect(storeQueryFor(ORIGIN, ["cafe"], { kind: "dong", dongCode: "11440565", radiusM: 300 })).toMatchObject({
      dongCode: "11440565",
    });
  });

  it("불러온 응답을 목록과 지도 매장으로 함께 돌려준다", async () => {
    const fetchStores = vi.fn().mockResolvedValue(list());
    const signal = new AbortController().signal;
    const loaded = await loadMapStores(storeQueryFor(ORIGIN, ["cafe"], { kind: "radius", radiusM: 500 }), ORIGIN, {
      signal,
      fetchStores,
    });
    expect(fetchStores).toHaveBeenCalledWith(expect.objectContaining({ radius: 500 }), signal);
    expect(loaded.list.total).toBe(2);
    expect(loaded.stores).toHaveLength(1);
  });

  it("요청이 실패하면 그 오류를 그대로 던진다", async () => {
    const fetchStores = vi.fn().mockRejectedValue(new Error("network"));
    await expect(
      loadMapStores(storeQueryFor(ORIGIN, [], { kind: "radius", radiusM: 500 }), ORIGIN, { fetchStores }),
    ).rejects.toThrow("network");
  });
});

describe("행정동 요약 (A07 dong_stats)", () => {
  const dong: DongStats = {
    source_regions: [{ code: "11440565", name: "공덕동" }],
    relation: "same",
    quarter: "20262",
    population_quarter: "20262",
    population_reference_only: false,
    floating_population: 412_000,
    population_by_time: { "00_06": 10, "06_11": 20, "11_14": 30, "14_17": 20, "17_21": 15, "21_24": 5 },
    population_by_age: null,
    population_per_store: 420,
    avg_sales_per_store: 52_000_000,
    sales_unit_verified: true,
    open_rate: 0.041,
    close_rate: 0.032,
    franchise_ratio: 0.21,
  } as DongStats;

  it("잠겨서 dong_stats 가 없으면 null 이다", () => {
    expect(toDongView(null)).toBeNull();
  });

  it("분기·개폐업률·시간대 비중을 화면 단위로 바꾼다", () => {
    const view = toDongView(dong)!;
    expect(view.quarter).toBe("2026년 2분기");
    expect(view.floatingPop).toBe(412_000);
    expect(view.openRatePct).toBe(4.1);
    expect(view.closeRatePct).toBe(3.2);
    expect(view.timeSlots.map((slot) => slot.slot)).toEqual(["00_06", "06_11", "11_14", "14_17", "17_21", "21_24"]);
    expect(view.timeSlots.find((slot) => slot.slot === "11_14")!.pct).toBe(30);
  });

  it("추정매출은 단위가 검증됐을 때만 만원 단위로 보여 준다", () => {
    expect(toDongView(dong)!.avgSalesMan).toBe(5200);
    expect(toDongView({ ...dong, sales_unit_verified: false })!.avgSalesMan).toBeNull();
    expect(toDongView({ ...dong, avg_sales_per_store: null })!.avgSalesMan).toBeNull();
  });

  it("값이 없는 항목은 지어내지 않고 null 이나 빈 목록으로 둔다", () => {
    const view = toDongView({ ...dong, floating_population: null, open_rate: null, population_by_time: null })!;
    expect(view.floatingPop).toBeNull();
    expect(view.openRatePct).toBeNull();
    expect(view.timeSlots).toEqual([]);
  });
});
