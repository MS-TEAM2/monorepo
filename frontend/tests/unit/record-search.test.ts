import { describe, expect, it } from "vitest";

import { sampleReports, type MyReports } from "@/lib/my-report";
import { highlightParts, recentRecords, recordEntries, searchRecords } from "@/lib/record-search";

const NOW = new Date("2026-12-01T09:00:00Z");

function reports(): MyReports {
  const samples = sampleReports(NOW);
  return {
    diagnoses: [
      ...samples.diagnoses,
      {
        id: "own-1",
        address: "서울 용산구 효창동 1-2",
        category_id: "cafe",
        dong_name: "효창동",
        created_at: "2026-12-01T08:00:00.000Z",
        expires_at: "2026-12-30T09:00:00.000Z",
      },
    ],
    contracts: samples.contracts,
  };
}

describe("recordEntries", () => {
  it("진단·계약서 기록을 최근 것부터 한 목록으로 만든다", () => {
    const titles = recordEntries(reports()).map((entry) => entry.title);
    // 효창동(1시간 전) → 계약서(1일 전) → 공덕동(2일 전) → 성수(6일 전)
    expect(titles[0]).toBe("진단: 효창동 카페");
    expect(titles[1]).toBe("계약서: 공덕동");
    expect(titles).toHaveLength(4);
  });

  it("최근 기록은 정한 개수만 돌려준다", () => {
    expect(recentRecords(reports(), 3)).toHaveLength(3);
    expect(recentRecords({ diagnoses: [], contracts: [] })).toEqual([]);
  });
});

describe("searchRecords", () => {
  it("동 이름으로 진단과 그 진단에 이은 계약서를 찾는다", () => {
    const hits = searchRecords(reports(), "공덕");
    expect(hits.map((hit) => hit.id)).toEqual(["sample-contract-1", "sample-diagnosis-1"]);
  });

  it("계약서 안의 단어는 항목·원문에서 찾고 그 글을 함께 돌려준다", () => {
    const [hit] = searchRecords(reports(), "부가가치세");
    expect(hit?.kind).toBe("contract");
    expect(hit?.snippet).toContain("부가가치세");
  });

  it("띄어쓰기와 대소문자를 무시한다", () => {
    expect(searchRecords(reports(), "효창 동").map((hit) => hit.id)).toEqual(["own-1"]);
  });

  it("빈 검색어나 없는 단어는 빈 목록이다", () => {
    expect(searchRecords(reports(), "  ")).toEqual([]);
    expect(searchRecords(reports(), "없는단어")).toEqual([]);
  });
});

describe("highlightParts", () => {
  it("원문의 띄어쓰기를 살려 맞는 부분을 나눈다", () => {
    expect(highlightParts("차임 월 금 삼백만원정", "월금")).toEqual([
      { text: "차임 ", match: false },
      { text: "월 금", match: true },
      { text: " 삼백만원정", match: false },
    ]);
  });

  it("맞는 곳이 없으면 글 전체를 그대로 돌려준다", () => {
    expect(highlightParts("보증금", "월세")).toEqual([{ text: "보증금", match: false }]);
  });
});
