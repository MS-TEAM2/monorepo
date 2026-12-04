import { ApiError } from "@/lib/api/errors";
import { defineMock } from "@/lib/api/mock";
import type { NearestStationResponse } from "@/lib/api/stations";
import { resolveSampleRegion } from "@/lib/mock/regions";

/**
 * A42 예시 응답. 역은 서울시 역사마스터 정보(784행, 2026-12-04 SCRUM-364에서 받은 CSV)의 실제 행 일부다.
 * 예시 동(NEIGHBORHOODS)·예시 주소(SAMPLE_PLACES) 중심마다 1km 안 가장 가까운 역과 그 역의 환승 노선 행,
 * 그리고 세종대로 일대(시청·서울역 등)를 둔다. 예시 상권에서 1km 넘게 떨어진 곳은 null 이다.
 */
const SAMPLE_STATIONS = [
  { id: "0150", name: "서울역", line: "1호선", lat: 37.556228, lng: 126.972135 },
  { id: "0151", name: "시청", line: "1호선", lat: 37.565715, lng: 126.977088 },
  { id: "0152", name: "종각", line: "1호선", lat: 37.570161, lng: 126.982923 },
  { id: "0153", name: "종로3가", line: "1호선", lat: 37.570406, lng: 126.991847 },
  { id: "0154", name: "종로5가", line: "1호선", lat: 37.570926, lng: 127.001849 },
  { id: "0201", name: "시청", line: "2호선", lat: 37.563588, lng: 126.975411 },
  { id: "0211", name: "성수", line: "2호선", lat: 37.544581, lng: 127.055961 },
  { id: "0216", name: "잠실(송파구청)", line: "2호선", lat: 37.513262, lng: 127.100159 },
  { id: "0221", name: "역삼", line: "2호선", lat: 37.500622, lng: 127.036456 },
  { id: "0222", name: "강남", line: "2호선", lat: 37.49799, lng: 127.027912 },
  { id: "0228", name: "서울대입구(관악구청)", line: "2호선", lat: 37.481247, lng: 126.952739 },
  { id: "0239", name: "홍대입구", line: "2호선", lat: 37.55679, lng: 126.923708 },
  { id: "1262", name: "공덕", line: "경의중앙선", lat: 37.542596, lng: 126.952099 },
  { id: "1264", name: "홍대입구", line: "경의중앙선", lat: 37.557641, lng: 126.926683 },
  { id: "1847", name: "서울숲", line: "분당선", lat: 37.543617, lng: 127.044707 },
  { id: "2528", name: "여의나루", line: "5호선", lat: 37.527098, lng: 126.932901 },
  { id: "2530", name: "공덕", line: "5호선", lat: 37.544431, lng: 126.951372 },
  { id: "2534", name: "광화문(세종문화회관)", line: "5호선", lat: 37.571525, lng: 126.97717 },
  { id: "2549", name: "강동", line: "5호선", lat: 37.535804, lng: 127.132481 },
  { id: "2627", name: "공덕", line: "6호선", lat: 37.543555, lng: 126.951678 },
  { id: "2631", name: "이태원", line: "6호선", lat: 37.534488, lng: 126.994302 },
  { id: "2815", name: "잠실(송파구청)", line: "8호선", lat: 37.514692, lng: 127.104338 },
  { id: "4202", name: "공덕", line: "공항철도1호선", lat: 37.54253, lng: 126.952024 },
  { id: "4203", name: "홍대입구", line: "공항철도1호선", lat: 37.557438, lng: 126.926715 },
  { id: "4307", name: "강남", line: "신분당선", lat: 37.496837, lng: 127.028104 },
] as const;

/** 서버(A42)와 같은 기준: 1,000m 안, 같은 이름 500m 안은 한 역(환승역), 분당 67m */
const MAX_DISTANCE_M = 1000;
const TRANSFER_RADIUS_M = 500;
const WALK_METERS_PER_MINUTE = 67;
const EARTH_RADIUS_M = 6_371_000;

type LatLng = { lat: number; lng: number };

function distanceM(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

export function sampleNearestStation(lat: number, lng: number): NearestStationResponse {
  const here = { lat, lng };
  const nearest = SAMPLE_STATIONS.map((station) => ({ station, distance: distanceM(here, station) })).reduce(
    (best, next) =>
      next.distance < best.distance || (next.distance === best.distance && next.station.id < best.station.id)
        ? next
        : best,
  );
  if (nearest.distance > MAX_DISTANCE_M) return { station: null };
  const lines = [
    ...new Set(
      SAMPLE_STATIONS.filter(
        (row) => row.name === nearest.station.name && distanceM(nearest.station, row) <= TRANSFER_RADIUS_M,
      ).map((row) => row.line),
    ),
  ].sort();
  const meters = Math.floor(nearest.distance + 0.5);
  return {
    station: {
      name: nearest.station.name,
      lines,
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
