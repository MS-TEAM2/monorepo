import { describe, expect, it } from "vitest";

import { distribution, dongNotes, formatCount, formatQuarter, formatRate, TIME_SLOT_LABELS } from "@/lib/area-summary";
import { sampleAreaSummary, toCountValue } from "@/lib/mock/areas";

const CENTER = { lat: 37.5571, lng: 126.9245, address: "서울 마포구 양화로 160" };

describe("표시 형식", () => {
  it("기준 분기와 값 없음을 표시한다", () => {
    expect(formatQuarter("20262")).toBe("2026년 2분기");
    expect(formatQuarter(null)).toBe("기준 분기 없음");
    expect(formatCount(null)).toBe("자료 없음");
    expect(formatCount(1234, "곳")).toBe("1,234곳");
    expect(formatRate(0.041)).toBe("4.1%");
    expect(formatRate(null)).toBe("자료 없음");
  });

  it("5건 미만은 정확한 값 대신 구간으로 보여 준다", () => {
    expect(toCountValue(4)).toEqual({ status: "masked", count: null, display: "5건 미만" });
    expect(toCountValue(12)).toEqual({ status: "exact", count: 12, display: "12" });
  });

  it("시간대 막대는 정해진 순서와 최댓값 대비 비율을 쓴다", () => {
    const rows = distribution({ "11_14": 50, "00_06": 100 }, TIME_SLOT_LABELS);
    expect(rows.map((r) => r.key)).toEqual(["00_06", "11_14"]);
    expect(rows[1]?.ratio).toBe(0.5);
  });

  it("나뉜 행정동은 분동 전 통합 값임을 알린다", () => {
    const dong = sampleAreaSummary(CENTER.lat, CENTER.lng, 500, "cafe", true).dong_stats!;
    expect(dongNotes({ ...dong, relation: "split" })).toContain("나뉜 행정동이라 분동 전 통합 값이에요.");
  });
});

describe("A07 예시 응답", () => {
  it("로그인 전에는 행정동 지표가 null 이고 잠겨 있다", () => {
    const summary = sampleAreaSummary(CENTER.lat, CENTER.lng, 500, "cafe", false);
    expect(summary.dong_stats).toBeNull();
    expect(summary.locked).toEqual(["dong_stats"]);
    expect(summary.missing).toEqual([]);
  });

  it("로그인 후에는 행정동 지표를 주고 없는 값은 missing 에 넣는다", () => {
    const summary = sampleAreaSummary(CENTER.lat, CENTER.lng, 500, "cafe", true);
    expect(summary.dong_stats?.quarter).toBe("20262");
    expect(summary.locked).toEqual([]);
    expect(summary.missing).toContain("avg_sales_per_store");
  });
});
