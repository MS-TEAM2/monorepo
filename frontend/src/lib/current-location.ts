import type { Neighborhood, Point } from "@/lib/mock/startup/types";
import { locateInSample } from "@/lib/sample-location";

/** 기기가 알려 준 실제 위경도. 지도는 이 자리로 옮겨 간다 */
export type Coords = { lat: number; lng: number };

/** 현재 위치를 예시 지도의 동·핀으로 바꾼 결과 */
export type LocateResult =
  | { kind: "found"; neighborhood: Neighborhood; pin: Point; coords: Coords }
  /** 위치는 얻었지만 예시 상권 근처가 아니다. 지도는 그 자리로 옮길 수 있다 */
  | { kind: "outside"; coords: Coords }
  /** 권한 거부·시간 초과 등으로 위치를 얻지 못했다 */
  | { kind: "failed" }
  /** 이 기기·브라우저에 위치 기능이 없다 */
  | { kind: "unsupported" };

/**
 * 기기의 현재 위치를 한 번 읽어 예시 지도의 동·핀으로 바꾼다 (specs/area-map R2).
 * 시작 선택 패널의 `현재 위치`, 지도의 GPS 버튼, 첫 진입 자동 위치가 함께 쓴다.
 */
export function locateCurrent(geolocation: Geolocation | undefined = globalGeolocation()): Promise<LocateResult> {
  if (!geolocation) return Promise.resolve({ kind: "unsupported" });
  return new Promise((resolve) => {
    geolocation.getCurrentPosition(
      (position) => {
        const coords = { lat: position.coords.latitude, lng: position.coords.longitude };
        const found = locateInSample(coords);
        resolve(found ? { kind: "found", ...found, coords } : { kind: "outside", coords });
      },
      () => resolve({ kind: "failed" }),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    );
  });
}

function globalGeolocation(): Geolocation | undefined {
  return typeof navigator === "undefined" ? undefined : navigator.geolocation;
}

/** 위치를 쓰지 못했을 때 보여 줄 안내. 찾았으면 null */
export function locateMessage(kind: LocateResult["kind"]): string | null {
  switch (kind) {
    case "found":
      return null;
    case "outside":
      return "지금 위치 근처는 예시 지도에 없어요. 예시 상권 6곳 중에서 골라 주세요.";
    case "failed":
      return "현재 위치를 가져오지 못했어요. 위치 권한을 확인하거나 동 이름으로 찾아 주세요.";
    case "unsupported":
      return "이 기기에서는 현재 위치를 쓸 수 없어요. 동 이름으로 찾아 주세요.";
  }
}
