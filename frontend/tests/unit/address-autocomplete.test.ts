import { describe, expect, it } from "vitest";

import { isRecommendedPick, locateCandidate } from "@/components/screens/entry-modal";
import type { GeocodeResult } from "@/lib/address/geocoder";
import { candidatesAnnouncement, moveActive } from "@/lib/address/use-autocomplete";
import { NEIGHBORHOODS } from "@/lib/mock/startup/data";

describe("후보 키보드 이동", () => {
  it("아래·위로 옮기고 끝에서 반대쪽으로 돈다", () => {
    expect(moveActive(-1, 1, 3)).toBe(0);
    expect(moveActive(-1, -1, 3)).toBe(2);
    expect(moveActive(2, 1, 3)).toBe(0);
    expect(moveActive(0, -1, 3)).toBe(2);
    expect(moveActive(1, 1, 3)).toBe(2);
  });

  it("후보가 없으면 -1", () => {
    expect(moveActive(-1, 1, 0)).toBe(-1);
  });
});

describe("후보 수 알림", () => {
  const a: GeocodeResult = { kind: "address", address: "서울 중구 1", lat: 0, lng: 0 };
  const p: GeocodeResult = { kind: "place", name: "가게", address: "서울 중구 2", lat: 0, lng: 0 };

  it("주소·상호 수를 나눠 알린다", () => {
    expect(candidatesAnnouncement([a, p, p])).toContain("후보 3개 (주소 1개, 상호 2개)");
    expect(candidatesAnnouncement([p])).toContain("후보 1개 (상호 1개)");
    expect(candidatesAnnouncement([])).toBe("검색 결과가 없어요.");
  });
});

describe("검색 후보를 예시 지도 위치로 (시작 선택 창)", () => {
  const gongdeok = NEIGHBORHOODS[0]!;

  it("예시 동 근처의 서울 후보는 그 동·핀과 주소를 돌려준다", () => {
    const result = locateCandidate({
      kind: "place",
      name: "공덕역 5호선",
      address: "서울 마포구 마포대로 92",
      lat: gongdeok.lat,
      lng: gongdeok.lng,
    });
    expect(result.kind).toBe("found");
    if (result.kind === "found") {
      expect(result.location.neighborhood.dongCode).toBe(gongdeok.dongCode);
      expect(result.location.address).toBe("서울 마포구 마포대로 92");
      expect(result.location.label).toBe("공덕역 5호선");
    }
  });

  it("서울 밖이면 outside", () => {
    expect(
      locateCandidate({ kind: "address", address: "경기 성남시 분당구 판교역로 166", lat: 37.39, lng: 127.11 }),
    ).toEqual({
      kind: "outside",
    });
  });

  it("예시 동에서 먼 서울 후보도 그 좌표로 고른다 (SCRUM-406)", () => {
    const result = locateCandidate({ kind: "address", address: "서울 노원구 동일로 1414", lat: 37.655, lng: 127.061 });
    expect(result.kind).toBe("found");
    if (result.kind === "found") {
      expect(result.location.coords).toEqual({ lat: 37.655, lng: 127.061 });
      expect(result.location.address).toBe("서울 노원구 동일로 1414");
    }
  });
});

describe("추천 상권 칩 선택 표시", () => {
  const seogyo = NEIGHBORHOODS[5]!;

  it("칩을 직접 눌러 고른 동만 켠다", () => {
    expect(isRecommendedPick(seogyo, seogyo)).toBe(true);
    expect(isRecommendedPick(null, seogyo)).toBe(false);
    expect(isRecommendedPick(NEIGHBORHOODS[0]!, seogyo)).toBe(false);
  });

  it("검색·현재 위치·지도로 고른 곳은 같은 예시 동이어도 켜지 않는다", () => {
    const picked = { ...seogyo, shortName: "망원1동", pinAddress: "서울 마포구 망원동 1", pinLabel: "망리단길" };
    expect(isRecommendedPick(picked, seogyo)).toBe(false);
    expect(isRecommendedPick({ ...seogyo, pinAddress: "마포 서교동 선택 위치" }, seogyo)).toBe(false);
  });
});
