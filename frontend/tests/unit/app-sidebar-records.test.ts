import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import {
  recordHref,
  SidebarRecordList,
  SidebarRecordsFailed,
  SidebarRecordsLoading,
} from "@/components/layout/app-sidebar";
import { clearLegacyRecords, LEGACY_RECORDS_KEY } from "@/lib/legacy-records";
import { SAMPLE_DIAGNOSIS_ID } from "@/lib/mock/diagnoses";
import { recentRecords } from "@/lib/record-search";
import type { SessionStorageLike } from "@/lib/session";

const DIAGNOSIS = {
  id: "d1",
  address: "서울 마포구 공덕동 1-2",
  category_id: "cafe",
  dong_name: "공덕동",
  created_at: "2026-12-01T08:00:00Z",
  expires_at: "2026-12-30T00:00:00Z",
};
const contract = (status: "confirmed" | "needs_review") => ({
  id: `c-${status}`,
  status,
  source: "upload" as const,
  diagnosis: null,
  created_at: "2026-11-30T08:00:00Z",
  expires_at: "2026-12-30T00:00:00Z",
});

describe("사이드바 분석기록 (SCRUM-284)", () => {
  it("진단은 결과 화면(/report?id=), 계약은 확인을 마쳤으면 결과, 아니면 확인 단계로 연다", () => {
    const [diagnosis, confirmed, review] = recentRecords(
      [DIAGNOSIS],
      [contract("confirmed"), { ...contract("needs_review"), created_at: "2026-11-29T08:00:00Z" }],
    );
    expect(recordHref(diagnosis!)).toBe("/report?id=d1");
    expect(recordHref(confirmed!)).toContain("c-confirmed");
    expect(recordHref(review!)).toContain("c-needs_review");
    expect(recordHref(confirmed!)).not.toBe(recordHref(review!).replace("c-needs_review", "c-confirmed"));
  });

  it("목록·빈 목록, 예시 기록 항목에만 예시 표시 (SCRUM-353)", () => {
    const entries = recentRecords([DIAGNOSIS, { ...DIAGNOSIS, id: SAMPLE_DIAGNOSIS_ID, dong_name: "서교동" }], []);
    const html = renderToStaticMarkup(createElement(SidebarRecordList, { entries, onOpen: () => {} }));
    expect(html).toContain("진단: 공덕동 카페");
    // 예시 모드(기본)에서 미리 넣은 예시 진단 한 건에만 붙는다
    expect(html.match(/예시 데이터/g)).toHaveLength(1);
    expect(
      renderToStaticMarkup(createElement(SidebarRecordList, { entries, onOpen: () => {}, isSample: () => false })),
    ).not.toContain("예시 데이터");
    expect(renderToStaticMarkup(createElement(SidebarRecordList, { entries: [], onOpen: () => {} }))).toContain(
      "아직 분석기록이 없어요",
    );
  });

  it("불러오는 중은 자리 표시, 실패하면 다시 시도", () => {
    expect(renderToStaticMarkup(createElement(SidebarRecordsLoading))).toContain('role="status"');
    const failed = renderToStaticMarkup(createElement(SidebarRecordsFailed, { onRetry: () => {} }));
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("다시 시도");
  });
});

describe("예전 분석기록 지우기", () => {
  it("남은 jcs.myReport.v1 을 지우고 다른 값은 그대로 둔다", () => {
    const data = new Map([
      [LEGACY_RECORDS_KEY, "{}"],
      ["jcs.checklist.v1", "{}"],
    ]);
    const storage: SessionStorageLike = {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => void data.set(key, value),
      removeItem: (key) => void data.delete(key),
    };
    clearLegacyRecords(storage);
    expect(data.has(LEGACY_RECORDS_KEY)).toBe(false);
    expect(data.has("jcs.checklist.v1")).toBe(true);
  });

  it("저장소를 못 써도 오류를 내지 않는다", () => {
    expect(() => clearLegacyRecords(null)).not.toThrow();
  });
});
