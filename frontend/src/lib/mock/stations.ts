import { SAMPLE_PLACES } from "@/lib/address/sample-places";
import { ApiError } from "@/lib/api/errors";
import { defineMock } from "@/lib/api/mock";
import type { NearestStationResponse } from "@/lib/api/stations";
import { offsetToLatLng } from "@/lib/explore";
import { resolveSampleRegion } from "@/lib/mock/regions";
import { NEIGHBORHOODS } from "@/lib/mock/startup/data";

/**
 * A42 예시 응답. 역은 두 가지다.
 * - 서울 열린데이터광장 역사마스터 샘플 5건(2026-12-04 호출 결과, 실제 좌표)
 * - 예시 동·예시 주소마다 중심에서 약 290m 떨어진 `○○동 예시`역 1곳. 실제 역이 아니라 화면 확인용 값이다.
 *   예시 매장은 예시 상권 둘레에만 있어서 이것이 없으면 예시 모드에서 줄을 볼 수 없다.
 * 예시 상권에서 1km 넘게 떨어진 곳은 null 이라 숨김도 확인할 수 있다.
 */
const SOURCE_SAMPLE_STATIONS = [
  { name: "서울역", line: "1호선", lat: 37.556228, lng: 126.972135 },
  { name: "시청", line: "1호선", lat: 37.565715, lng: 126.977088 },
  { name: "종각", line: "1호선", lat: 37.570161, lng: 126.982923 },
  { name: "종로3가", line: "1호선", lat: 37.570406, lng: 126.991847 },
  { name: "종로5가", line: "1호선", lat: 37.570926, lng: 127.001849 },
];
// 지도의 예시 동(NEIGHBORHOODS)과 주소 검색 예시(SAMPLE_PLACES)는 중심이 달라 둘 다 둔다
const PLACE_SAMPLE_STATIONS = [
  ...NEIGHBORHOODS.map((place) => ({ name: `${place.shortName} 예시`, center: place })),
  ...SAMPLE_PLACES.flatMap((place) =>
    place.region?.dong_name ? [{ name: `${place.region.dong_name} 예시`, center: place }] : [],
  ),
].map(({ name, center }) => ({ name, line: "예시선", ...offsetToLatLng(center, 250, -150) }));
const SAMPLE_STATIONS = [...SOURCE_SAMPLE_STATIONS, ...PLACE_SAMPLE_STATIONS];

const MAX_DISTANCE_M = 1000;
const WALK_METERS_PER_MINUTE = 67;
const EARTH_RADIUS_M = 6_371_000;

function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

export function sampleNearestStation(lat: number, lng: number): NearestStationResponse {
  const nearest = SAMPLE_STATIONS.map((station) => ({ station, distance: distanceM({ lat, lng }, station) })).reduce(
    (best, next) => (next.distance < best.distance ? next : best),
  );
  if (nearest.distance > MAX_DISTANCE_M) return { station: null };
  const meters = Math.floor(nearest.distance + 0.5);
  return {
    station: {
      name: nearest.station.name,
      lines: [nearest.station.line],
      distance_m: meters,
      walk_minutes: Math.max(1, Math.ceil(meters / WALK_METERS_PER_MINUTE)),
    },
  };
}

defineMock("GET", "/api/v1/stations/nearest", ({ query }) => {
  const lat = Number(query.get("lat"));
  const lng = Number(query.get("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new ApiError("validation", 422, "validation_error");
  }
  if (!resolveSampleRegion(lat, lng).supported) {
    throw new ApiError("validation", 400, "out_of_service_area");
  }
  return sampleNearestStation(lat, lng);
});
