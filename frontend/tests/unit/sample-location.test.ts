import { describe, expect, it } from "vitest";

import { MAP_SIZE, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import { latLngToMapPoint } from "@/lib/mock/startup/geo";
import { locateInSample, locateNearSample } from "@/lib/sample-location";

describe("현재 위치를 예시 지도로 바꾸기 (specs/area-map R2)", () => {
  it("예시 동 기준점이면 그 동의 지도 가운데에 핀을 둔다", () => {
    const area = NEIGHBORHOODS[1]!;
    const found = locateInSample({ lat: area.lat, lng: area.lng });
    expect(found?.neighborhood.dongCode).toBe(area.dongCode);
    expect(found?.pin).toEqual({ x: MAP_SIZE.width / 2, y: MAP_SIZE.height / 2 });
  });

  it("가까운 예시 동을 고르고 핀은 지도 안쪽으로 맞춘다", () => {
    const area = NEIGHBORHOODS[0]!;
    const found = locateInSample({ lat: area.lat + 0.01, lng: area.lng });
    expect(found?.neighborhood.dongCode).toBe(area.dongCode);
    expect(found!.pin.y).toBeGreaterThanOrEqual(30);
  });

  it("예시 동에서 멀면 null", () => {
    expect(locateInSample({ lat: 35.1796, lng: 129.0756 })).toBeNull();
  });
});

describe("어디서나 가까운 예시 동 기준으로 바꾸기 (SCRUM-406)", () => {
  it("예시 동에서 멀어도 가장 가까운 예시 동을 기준으로 고른 자리에 핀을 둔다", () => {
    // 노원구: 예시 상권 6곳 모두에서 1.5km 넘게 떨어진 서울 위치
    const position = { lat: 37.655, lng: 127.061 };
    expect(locateInSample(position)).toBeNull();
    const found = locateNearSample(position);
    const nearest = NEIGHBORHOODS.find((area) => area.dongCode === found.neighborhood.dongCode)!;
    // 핀을 지도 가장자리로 당기지 않아야 핀 위치가 고른 좌표와 같다
    expect(found.pin).toEqual(latLngToMapPoint(position, nearest));
    expect(found.pin.y).toBeLessThan(0);
  });

  it("예시 동 근처면 locateInSample 과 같은 동을 고른다", () => {
    const area = NEIGHBORHOODS[3]!;
    expect(locateNearSample({ lat: area.lat, lng: area.lng }).neighborhood.dongCode).toBe(area.dongCode);
  });
});

describe("defaultStartLocation (SCRUM-407)", () => {
  it("위치를 못 얻었을 때 쓸 기본 위치는 공덕동이다", async () => {
    const { defaultStartLocation, DEFAULT_START_DONG_CODE } = await import("@/lib/sample-location");
    const result = defaultStartLocation();
    expect(result.neighborhood.dongCode).toBe(DEFAULT_START_DONG_CODE);
    expect(result.neighborhood.shortName).toBe("공덕동");
    expect(result.coords).toEqual({ lat: result.neighborhood.lat, lng: result.neighborhood.lng });
  });
});
