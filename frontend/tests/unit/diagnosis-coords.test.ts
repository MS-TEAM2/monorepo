import { describe, expect, it } from "vitest";

import { locateCandidate } from "@/components/screens/entry-modal";
import { diagnosisRequest, selectionFromDiagnosis, type Selection } from "@/components/screens/startup-provider";
import { locateCurrent } from "@/lib/current-location";
import { lookupRegion, pinLatLng } from "@/lib/map-region";
import { CATEGORIES, INITIAL_FORM, INITIAL_PIN, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import { mapPointToLatLng } from "@/lib/mock/startup/geo";
import type { Neighborhood, Point } from "@/lib/mock/startup/types";
import { locateInSample } from "@/lib/sample-location";

/**
 * 진단 요청(A09)의 좌표가 고른 위치의 좌표인지 (SCRUM-290).
 * 좌표는 handoff "자리 이력을 켜는 조건과 좌표 확인"의 2026-12-01 실행 확인에서 쓴 값이다.
 * 그때는 세 곳 모두 공덕동 예시 기준점 (37.5441, 126.9515)이 갔다.
 */

const GONGDEOK = NEIGHBORHOODS[0]!;
const CAFE = CATEGORIES.find((c) => c.id === "cafe")!;
const SEARCH_A = { lat: 37.546321, lng: 126.953987 };
const SEARCH_B = { lat: 37.540512, lng: 126.949011 };
const DEVICE = { lat: 37.542789, lng: 126.949123 };

const noAddress = async () => null;
const gongdeokDong = async () => ({
  dong_code: GONGDEOK.dongCode,
  dong_name: GONGDEOK.shortName,
  gu_name: GONGDEOK.gu,
  supported: true,
});

function selectionAt(neighborhood: Neighborhood, pinCenter: Point): Selection {
  return { neighborhood, category: CAFE, categories: [CAFE], radiusM: 500, pinCenter };
}

/** 화면의 placeAt 과 같은 순서: 고른 곳의 행정동을 찾아 선택값을 만들고, 그 선택값으로 A09 요청을 만든다 */
async function requestFor(
  base: Neighborhood,
  pin: Point,
  options: { address?: string; label?: string; coords?: { lat: number; lng: number } } = {},
) {
  const region = await lookupRegion(base, pin, { ...options, resolve: gongdeokDong, reverse: noAddress });
  if (region.kind !== "found") throw new Error(`행정동을 찾지 못함: ${region.kind}`);
  return diagnosisRequest(selectionAt(region.neighborhood, pin), INITIAL_FORM);
}

async function searchRequest(point: { lat: number; lng: number }, address: string) {
  const located = locateCandidate({ kind: "address", address, ...point });
  if (located.kind !== "found") throw new Error(`예시 지도 밖: ${located.kind}`);
  const { neighborhood, pin, ...options } = located.location;
  return requestFor(neighborhood, pin, options);
}

function fakeGeolocation(position: { lat: number; lng: number }): Geolocation {
  return {
    getCurrentPosition: (success) =>
      success({ coords: { latitude: position.lat, longitude: position.lng } } as GeolocationPosition),
    watchPosition: () => 0,
    clearWatch: () => {},
  };
}

describe("진단 요청은 고른 위치의 좌표를 보낸다 (SCRUM-290)", () => {
  it("검색 결과: 고른 후보의 좌표를 보낸다", async () => {
    const request = await searchRequest(SEARCH_A, "서울 마포구 마포대로 100");
    expect([request.lat, request.lng]).toEqual([SEARCH_A.lat, SEARCH_A.lng]);
    expect(request.address).toBe("서울 마포구 마포대로 100");
  });

  it("현재 위치: 기기가 알려 준 좌표를 보낸다", async () => {
    const located = await locateCurrent(fakeGeolocation(DEVICE));
    if (located.kind !== "found") throw new Error(`현재 위치를 쓰지 못함: ${located.kind}`);
    const request = await requestFor(located.neighborhood, located.pin, { coords: located.coords });
    expect([request.lat, request.lng]).toEqual([DEVICE.lat, DEVICE.lng]);
  });

  it("지도 클릭·길게 누르기: 누른 핀 위치의 좌표를 보낸다", async () => {
    const pin = { x: INITIAL_PIN.x + 120, y: INITIAL_PIN.y - 80 };
    const request = await requestFor(GONGDEOK, pin);
    const expected = mapPointToLatLng(pin, GONGDEOK);
    expect([request.lat, request.lng]).toEqual([expected.lat, expected.lng]);
    expect([request.lat, request.lng]).not.toEqual([GONGDEOK.lat, GONGDEOK.lng]);
  });

  it("같은 예시 동의 서로 다른 주소는 서로 다른 좌표로 보낸다", async () => {
    const a = await searchRequest(SEARCH_A, "서울 마포구 마포대로 100");
    const b = await searchRequest(SEARCH_B, "서울 마포구 마포대로 20");
    expect(locateInSample(SEARCH_A)?.neighborhood.dongCode).toBe(locateInSample(SEARCH_B)?.neighborhood.dongCode);
    expect([a.lat, a.lng]).toEqual([SEARCH_A.lat, SEARCH_A.lng]);
    expect([b.lat, b.lng]).toEqual([SEARCH_B.lat, SEARCH_B.lng]);
  });

  it("예시 지도 가장자리로 당겨진 핀이어도 고른 곳의 좌표를 보낸다", async () => {
    // 예시 동 기준점에서 북쪽으로 1.2km: 예시 지도(세로 약 ±1.19km) 밖이라 핀이 가장자리 안쪽으로 당겨진다
    const far = { lat: GONGDEOK.lat + 1200 / 111_320, lng: GONGDEOK.lng };
    const located = locateInSample(far);
    expect(located?.neighborhood.dongCode).toBe(GONGDEOK.dongCode);
    const fromPin = mapPointToLatLng(located!.pin, GONGDEOK);
    expect(Math.abs(fromPin.lat - far.lat) * 111_320).toBeGreaterThan(100);

    const request = await searchRequest(far, "서울 마포구 도화동 1");
    expect([request.lat, request.lng]).toEqual([far.lat, far.lng]);
  });

  it("예시 동을 그대로 고르면 핀 위치(기준점)를 보낸다", () => {
    const request = diagnosisRequest(selectionAt(GONGDEOK, INITIAL_PIN), INITIAL_FORM);
    expect(request.lat).toBeCloseTo(GONGDEOK.lat, 9);
    expect(request.lng).toBeCloseTo(GONGDEOK.lng, 9);
  });

  it("다시 연 진단은 그때 보낸 좌표를 그대로 다시 보낸다", () => {
    const far = { lat: GONGDEOK.lat + 1200 / 111_320, lng: GONGDEOK.lng };
    const restored = selectionFromDiagnosis({
      address: "서울 마포구 도화동 1",
      ...far,
      category_id: CAFE.id,
      dong_code: GONGDEOK.dongCode,
      dong_name: GONGDEOK.shortName,
      gu_name: GONGDEOK.gu,
    });
    expect(restored).not.toBeNull();
    const request = diagnosisRequest(restored!, INITIAL_FORM);
    expect([request.lat, request.lng]).toEqual([far.lat, far.lng]);
  });

  it("실제 좌표가 있으면 핀에서 되돌리지 않는다", () => {
    expect(pinLatLng(GONGDEOK, INITIAL_PIN, DEVICE)).toEqual(DEVICE);
    expect(pinLatLng(GONGDEOK, INITIAL_PIN)).toEqual(mapPointToLatLng(INITIAL_PIN, GONGDEOK));
  });
});
