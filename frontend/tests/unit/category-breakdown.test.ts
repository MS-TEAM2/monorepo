import { describe, expect, it } from "vitest";

import type { StoreList } from "@/lib/api/stores";
import { dongIndicatorRowsFrom, dongStoreRowsFrom, radiusCountsFrom, radiusRowsFrom } from "@/lib/category-breakdown";
import { sampleAreaSummary } from "@/lib/mock/areas";
import { CATEGORIES, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import type { Category, Neighborhood } from "@/lib/mock/startup/types";

const area = NEIGHBORHOODS[0] as Neighborhood;
const [korean, chinese] = CATEGORIES as [Category, Category, ...Category[]];
const summaryFor = (id: string, authenticated = true) => sampleAreaSummary(area.lat, area.lng, 500, id, authenticated);

describe("업종별 표 (SCRUM-330)", () => {
  it("반경 업종별 줄은 업종마다 부른 A07 의 영업·1년 개업·1년 폐업을 쓴다", () => {
    const summaries = new Map([[korean.id, summaryFor(korean.id)]]);
    const [first, second] = radiusRowsFrom([korean, chinese], summaries);
    const stats = summaries.get(korean.id)!.radius_stats;
    expect(first?.counts).toEqual({
      active: stats.same_category_count,
      opened: stats.opened_1y,
      closed: stats.closed_1y,
    });
    // 아직 안 왔거나 실패한 업종은 비운다
    expect(second?.counts).toEqual({ active: null, opened: null, closed: null });
  });

  it("반경 합계가 없으면 모두 비운다", () => {
    expect(radiusCountsFrom(null)).toEqual({ active: null, opened: null, closed: null });
  });

  it("행정동 업종별 줄은 A05 category_counts 의 영업 수만 쓰고, 없는 업종은 0건이다", () => {
    const list = { category_counts: [{ category_id: korean.id, count: 12 }] } as unknown as StoreList;
    const rows = dongStoreRowsFrom([korean, chinese], list);
    expect(rows.map((r) => r.counts)).toEqual([
      { active: 12, opened: null, closed: null },
      { active: 0, opened: null, closed: null },
    ]);
    // 응답 전이면 비운다
    expect(dongStoreRowsFrom([korean], null)[0]?.counts.active).toBeNull();
  });

  it("행정동 지표는 로그인해서 dong_stats 가 왔을 때만 줄에 값이 있다", () => {
    const loggedIn = dongIndicatorRowsFrom([korean], new Map([[korean.id, summaryFor(korean.id)]]));
    expect(loggedIn[0]?.view?.quarter).toBe("2026년 2분기");
    const loggedOut = dongIndicatorRowsFrom([korean], new Map([[korean.id, summaryFor(korean.id, false)]]));
    expect(loggedOut[0]?.view).toBeNull();
  });
});
