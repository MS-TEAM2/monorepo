import { describe, expect, it } from "vitest";

import {
  addRecentArea,
  loadRecentAreas,
  MAX_RECENT_AREAS,
  parseRecentAreas,
  RECENT_AREA_STORAGE_KEY,
  recentKey,
  removeRecentArea,
  saveRecentAreas,
  type RecentArea,
} from "@/lib/recent-area-search";

const place = (address: string, name?: string): RecentArea => ({
  type: "place",
  label: name ?? address,
  place: { kind: name ? "place" : "address", address, lat: 37.5, lng: 126.9, ...(name && { name }) },
});

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    data,
  };
}

describe("최근 주소 검색 기록", () => {
  it("새 기록을 맨 앞에 넣고 같은 곳은 앞으로 옮긴다", () => {
    const a = place("서울 마포구 마포대로 92");
    const b = { type: "area", label: "공덕동", dongCode: "1144057000" } as const;
    const list = addRecentArea(addRecentArea(addRecentArea([], a), b), a);

    expect(list.map(recentKey)).toEqual([recentKey(a), recentKey(b)]);
  });

  it(`${MAX_RECENT_AREAS}개까지만 남긴다`, () => {
    let list: RecentArea[] = [];
    for (let i = 0; i < MAX_RECENT_AREAS + 2; i += 1) list = addRecentArea(list, place(`주소 ${i}`));

    expect(list).toHaveLength(MAX_RECENT_AREAS);
    expect(list[0]).toEqual(place(`주소 ${MAX_RECENT_AREAS + 1}`));
  });

  it("하나를 지운다", () => {
    const a = place("주소 A");
    const b = place("주소 B", "가게");

    expect(removeRecentArea([a, b], recentKey(a))).toEqual([b]);
  });

  it("깨진 값·틀린 항목은 버린다", () => {
    expect(parseRecentAreas("{")).toEqual([]);
    expect(parseRecentAreas('{"a":1}')).toEqual([]);
    expect(
      parseRecentAreas(JSON.stringify([place("주소 A"), { type: "place", label: "x", place: { kind: "address" } }, 3])),
    ).toEqual([place("주소 A")]);
  });

  it("저장하고 다시 읽는다. 비면 지운다", () => {
    const storage = memoryStorage();
    saveRecentAreas([place("주소 A")], storage);
    expect(loadRecentAreas(storage)).toEqual([place("주소 A")]);

    saveRecentAreas([], storage);
    expect(storage.data.has(RECENT_AREA_STORAGE_KEY)).toBe(false);
  });

  it("저장소가 없어도 오류 없이 빈 기록이다", () => {
    expect(loadRecentAreas(null)).toEqual([]);
    expect(() => saveRecentAreas([place("주소 A")], null)).not.toThrow();
  });
});
