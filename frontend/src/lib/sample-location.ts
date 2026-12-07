import { latLngToMapPoint, type LatLng } from "@/lib/mock/startup/geo";
import { MAP_SIZE, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import type { Neighborhood, Point } from "@/lib/mock/startup/types";

/** 예시 동 기준점에서 이보다 멀면 예시 지도에 없는 곳으로 본다 */
const MAX_DISTANCE_M = 1500;
const EDGE_PX = 30;

function distanceM(a: LatLng, b: LatLng): number {
  const north = (a.lat - b.lat) * 111_320;
  const east = (a.lng - b.lng) * 111_320 * Math.cos((b.lat * Math.PI) / 180);
  return Math.sqrt(north * north + east * east);
}

function nearestSample(position: LatLng): { neighborhood: Neighborhood; distance: number } {
  let nearest: { neighborhood: Neighborhood; distance: number } | null = null;
  for (const neighborhood of NEIGHBORHOODS) {
    const distance = distanceM(position, neighborhood);
    if (!nearest || distance < nearest.distance) nearest = { neighborhood, distance };
  }
  if (!nearest) throw new Error("예시 동이 없습니다");
  return nearest;
}

/**
 * 현재 위치(위경도)를 예시 지도의 동과 핀 위치로 바꾼다. 가장 가까운 예시 동 기준점에서 1.5km 밖이면 null.
 * 예시 응답 모드처럼 예시 동 데이터만 있을 때 쓴다. 실제 데이터로 고를 때는 locateNearSample 을 쓴다.
 */
export function locateInSample(position: LatLng): { neighborhood: Neighborhood; pin: Point } | null {
  const nearest = nearestSample(position);
  if (nearest.distance > MAX_DISTANCE_M) return null;
  const point = latLngToMapPoint(position, nearest.neighborhood);
  return {
    neighborhood: nearest.neighborhood,
    pin: {
      x: Math.min(MAP_SIZE.width - EDGE_PX, Math.max(EDGE_PX, point.x)),
      y: Math.min(MAP_SIZE.height - EDGE_PX, Math.max(EDGE_PX, point.y)),
    },
  };
}

/**
 * 위경도를 가장 가까운 예시 동 기준의 핀으로 바꾼다. 거리 제한이 없다 (SCRUM-406).
 * 지도를 길게 눌러 고를 때처럼 예시 동은 좌표 기준점으로만 쓰고, 매장·요약은 핀 좌표로 실제 데이터를 받는다.
 * 핀을 지도 가장자리로 당기지 않아 핀 위치가 고른 좌표와 같다. 서울인지는 화면이 A04 로 확인한다.
 */
export function locateNearSample(position: LatLng): { neighborhood: Neighborhood; pin: Point } {
  const { neighborhood } = nearestSample(position);
  return { neighborhood, pin: latLngToMapPoint(position, neighborhood) };
}

/** 위치를 얻지 못했을 때 앱이 처음 보여 주는 동. 공덕동 */
export const DEFAULT_START_DONG_CODE = "11440565";

/**
 * 첫 진입에 현재 위치를 못 얻거나 서울 밖일 때 지도를 띄울 기본 위치 (SCRUM-407).
 * 예시 동 기준점(공덕동)에 핀을 두므로 A04 를 부르지 않고도 바로 그릴 수 있다.
 */
export function defaultStartLocation(): { neighborhood: Neighborhood; pin: Point; coords: LatLng } {
  const neighborhood = NEIGHBORHOODS.find((item) => item.dongCode === DEFAULT_START_DONG_CODE) ?? NEIGHBORHOODS[0];
  if (!neighborhood) throw new Error("예시 동이 없습니다");
  const coords = { lat: neighborhood.lat, lng: neighborhood.lng };
  return { neighborhood, pin: latLngToMapPoint(coords, neighborhood), coords };
}
