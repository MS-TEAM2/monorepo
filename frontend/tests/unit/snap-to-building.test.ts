import { describe, expect, it, vi } from "vitest";

import { BUILDING_SNAP_MAX_M, lookupRegion, snapToBuilding } from "@/lib/map-region";
import { INITIAL_PIN, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import { mapPointToLatLng } from "@/lib/mock/startup/geo";

const GONGDEOK = NEIGHBORHOODS[0]!;
const sameDong = async () => ({
  dong_code: GONGDEOK.dongCode,
  dong_name: GONGDEOK.shortName,
  gu_name: GONGDEOK.gu,
  supported: true,
});
/** 북쪽으로 m 만큼 옮긴 좌표 */
const north = (from: { lat: number; lng: number }, m: number) => ({ lat: from.lat + m / 111_320, lng: from.lng });

const PIN = { x: INITIAL_PIN.x + 40, y: INITIAL_PIN.y - 20 };
const PRESSED = mapPointToLatLng(PIN, GONGDEOK);

describe("지도로 고르면 그 주소의 건물 좌표로 맞춘다 (SCRUM-301)", () => {
  it("찾은 주소의 건물 좌표가 가까우면 그 좌표를 쓴다", async () => {
    const building = north(PRESSED, 12);
    expect(await snapToBuilding(PRESSED, "서울 마포구 만리재로 69", async () => building)).toBe(building);
  });

  it(`누른 곳에서 ${BUILDING_SNAP_MAX_M}m 보다 멀면 누른 좌표를 쓴다`, async () => {
    expect(await snapToBuilding(PRESSED, "서울 마포구 만리재로 69", async () => north(PRESSED, 150))).toBe(PRESSED);
  });

  it("주소가 없거나, 좌표를 못 찾거나, 찾다가 실패하면 누른 좌표를 쓴다", async () => {
    const locate = vi.fn(async () => north(PRESSED, 5));
    expect(await snapToBuilding(PRESSED, null, locate)).toBe(PRESSED);
    expect(locate).not.toHaveBeenCalled();
    expect(await snapToBuilding(PRESSED, "주소", async () => null)).toBe(PRESSED);
    expect(
      await snapToBuilding(PRESSED, "주소", async () => {
        throw new Error("카카오 오류");
      }),
    ).toBe(PRESSED);
  });

  it("지도로 고르면 카카오가 찾아 준 주소를 다시 좌표로 바꿔 진단 좌표로 담는다", async () => {
    const building = north(PRESSED, 8);
    const locate = vi.fn(async () => building);
    const result = await lookupRegion(GONGDEOK, PIN, {
      resolve: sameDong,
      reverse: async () => "서울 마포구 만리재로 69",
      locate,
    });
    if (result.kind !== "found") throw new Error(result.kind);
    expect(locate).toHaveBeenCalledWith("서울 마포구 만리재로 69");
    expect([result.neighborhood.pinLat, result.neighborhood.pinLng]).toEqual([building.lat, building.lng]);
    expect(result.neighborhood.pinAddress).toBe("서울 마포구 만리재로 69");
  });

  it("현재 위치(좌표만 받음)도 건물 좌표로 맞춘다", async () => {
    const gps = north(GONGDEOK, 30);
    const building = north(gps, 6);
    const result = await lookupRegion(GONGDEOK, INITIAL_PIN, {
      coords: gps,
      resolve: sameDong,
      reverse: async () => "서울 마포구 공덕동 1",
      locate: async () => building,
    });
    if (result.kind !== "found") throw new Error(result.kind);
    expect([result.neighborhood.pinLat, result.neighborhood.pinLng]).toEqual([building.lat, building.lng]);
  });

  it("주소 검색으로 고르면 이미 건물 좌표라 다시 찾지 않는다", async () => {
    const searched = { lat: 37.5463, lng: 126.9532 };
    const locate = vi.fn(async () => north(searched, 3));
    const result = await lookupRegion(GONGDEOK, INITIAL_PIN, {
      address: "서울 마포구 마포대로 136",
      coords: searched,
      resolve: sameDong,
      reverse: async () => null,
      locate,
    });
    if (result.kind !== "found") throw new Error(result.kind);
    expect(locate).not.toHaveBeenCalled();
    expect([result.neighborhood.pinLat, result.neighborhood.pinLng]).toEqual([searched.lat, searched.lng]);
  });

  it("행정동 판정(A04)은 누른 좌표로 한다", async () => {
    const resolve = vi.fn(sameDong);
    await lookupRegion(GONGDEOK, PIN, {
      resolve,
      reverse: async () => "서울 마포구 만리재로 69",
      locate: async () => north(PRESSED, 8),
    });
    expect(resolve).toHaveBeenCalledWith(PRESSED.lat, PRESSED.lng);
  });
});
