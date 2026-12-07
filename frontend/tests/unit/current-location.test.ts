import { describe, expect, it } from "vitest";

import { locateCurrent, locateMessage } from "@/lib/current-location";
import { NEIGHBORHOODS } from "@/lib/mock/startup/data";

/** getCurrentPosition 이 성공하거나 실패하도록 꾸민 위치 기능 */
function fakeGeolocation(position: { lat: number; lng: number } | null): Geolocation {
  return {
    getCurrentPosition: (success, error) => {
      if (position) {
        success({ coords: { latitude: position.lat, longitude: position.lng } } as GeolocationPosition);
      } else {
        error?.({ code: 1, message: "denied" } as GeolocationPositionError);
      }
    },
    watchPosition: () => 0,
    clearWatch: () => {},
  };
}

describe("현재 위치 찾기 (SCRUM-219)", () => {
  it("예시 상권 근처면 그 동과 핀을 돌려준다", async () => {
    const area = NEIGHBORHOODS[2]!;
    const result = await locateCurrent(fakeGeolocation({ lat: area.lat, lng: area.lng }));
    expect(result.kind).toBe("found");
    if (result.kind === "found") expect(result.neighborhood.dongCode).toBe(area.dongCode);
  });

  it("예시 상권에서 멀어도 그 자리를 돌려준다 (SCRUM-406)", async () => {
    // 서울인지는 화면이 A04 로 확인한다
    const coords = { lat: 37.655, lng: 127.061 };
    const result = await locateCurrent(fakeGeolocation(coords));
    expect(result.kind).toBe("found");
    if (result.kind === "found") expect(result.coords).toEqual(coords);
  });

  it("권한이 없으면 failed, 위치 기능이 없으면 unsupported", async () => {
    expect(await locateCurrent(fakeGeolocation(null))).toEqual({ kind: "failed" });
    expect(await locateCurrent(undefined)).toEqual({ kind: "unsupported" });
  });

  it("찾지 못한 경우에만 안내 문구가 있다", () => {
    expect(locateMessage("found")).toBeNull();
    for (const kind of ["failed", "unsupported"] as const) expect(locateMessage(kind)).toBeTruthy();
  });
});
