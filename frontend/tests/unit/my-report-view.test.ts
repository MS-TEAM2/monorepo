import { describe, expect, it } from "vitest";

import {
  CONTRACT_RECORDS_PATH,
  formatRecordTime,
  MY_REPORT_PATHS,
  MY_REPORT_PREVIEW_COUNT,
  previewRecords,
} from "@/lib/my-report-view";
import { isNavActive } from "@/lib/navigation";
import { isProtectedPath } from "@/lib/return-to";
import { tabRootOf } from "@/lib/tab-memory";

describe("마이페이지 최신 기록 (SCRUM-248)", () => {
  it("3개까지만 보여 주고, 더 있을 때만 전체 보기를 둔다", () => {
    expect(MY_REPORT_PREVIEW_COUNT).toBe(3);
    expect(previewRecords([1, 2, 3, 4, 5])).toEqual({ shown: [1, 2, 3], hasMore: true });
    expect(previewRecords([1, 2, 3])).toEqual({ shown: [1, 2, 3], hasMore: false });
    expect(previewRecords([])).toEqual({ shown: [], hasMore: false });
  });

  it("기록 시각은 날짜와 시:분이다", () => {
    const iso = new Date(2026, 10, 30, 14, 5).toISOString();
    expect(formatRecordTime(iso)).toBe("2026.11.30 14:05");
    expect(formatRecordTime("잘못된 값")).toBe("");
  });

  it("전체 보기 페이지도 로그인이 필요한 마이페이지 아래 주소다", () => {
    expect(isProtectedPath(MY_REPORT_PATHS.diagnoses)).toBe(true);
    expect(isProtectedPath(MY_REPORT_PATHS.contracts)).toBe(true);
  });
});

describe("계약서 탭의 계약서 검토 전체", () => {
  it("계약서 탭 아래 주소라 하단 탭 강조·탭 기억·로그인 확인이 계약서 탭을 따른다", () => {
    expect(CONTRACT_RECORDS_PATH).toBe("/contract/records");
    expect(isNavActive(CONTRACT_RECORDS_PATH, "/contract")).toBe(true);
    expect(isNavActive(CONTRACT_RECORDS_PATH, MY_REPORT_PATHS.home)).toBe(false);
    expect(tabRootOf(CONTRACT_RECORDS_PATH)).toBe("/contract");
    expect(isProtectedPath(CONTRACT_RECORDS_PATH)).toBe(true);
  });
});
