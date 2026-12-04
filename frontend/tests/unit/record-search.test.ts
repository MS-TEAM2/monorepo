import { describe, expect, it } from "vitest";

import type { ContractListItem } from "@/lib/api/contracts";
import type { DiagnosisListItem } from "@/lib/api/diagnoses";
import { recentRecords, recordEntries } from "@/lib/record-search";

const diagnosis = (id: string, dong: string, category: string, createdAt: string): DiagnosisListItem => ({
  id,
  address: `서울 마포구 ${dong} 1-2`,
  category_id: category,
  dong_name: dong,
  created_at: createdAt,
  expires_at: "2026-12-30T00:00:00Z",
});

const contract = (id: string, createdAt: string, address: string | null): ContractListItem => ({
  id,
  status: "confirmed",
  source: "upload",
  diagnosis: address ? { id: `d-${id}`, address, category_id: "cafe" } : null,
  created_at: createdAt,
  expires_at: "2026-12-30T00:00:00Z",
});

const DIAGNOSES = [
  diagnosis("d1", "효창동", "cafe", "2026-12-01T08:00:00Z"),
  diagnosis("d2", "공덕동", "korean", "2026-11-29T08:00:00Z"),
];
const CONTRACTS = [
  contract("c1", "2026-11-30T08:00:00Z", "서울 마포구 연남동 3-4"),
  contract("c2", "2026-11-28T08:00:00Z", null),
];

describe("사이드바 최근 기록 (SCRUM-284, A10·A32)", () => {
  it("진단·계약서를 최근 것부터 한 목록으로 만든다", () => {
    expect(recordEntries(DIAGNOSES, CONTRACTS).map((entry) => entry.title)).toEqual([
      "진단: 효창동 카페",
      "계약서: 연남동",
      "진단: 공덕동 한식",
      "계약서: 진단 없이 검토",
    ]);
  });

  it("최근 몇 개만 고르고, 원래 항목을 함께 둔다(누르면 열 주소에 쓴다)", () => {
    const recent = recentRecords(DIAGNOSES, CONTRACTS, 3);
    expect(recent.map((entry) => `${entry.kind}:${entry.id}`)).toEqual(["diagnosis:d1", "contract:c1", "diagnosis:d2"]);
    expect(recent[1]?.item).toBe(CONTRACTS[0]);
  });

  it("기록이 없으면 빈 목록", () => {
    expect(recentRecords([], [])).toEqual([]);
  });
});
