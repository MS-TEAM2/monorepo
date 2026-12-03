import type { RegionBoundaryResponse } from "@/lib/api/regions";
import boundaries from "@/lib/mock/dong-boundaries.json";

/**
 * 행정동 경계 (상권 지도 `행정동` 탭).
 * 화면은 경계 API(A38)로 받는다: `lib/dong-boundary-loader.ts` 가 받아 `toDongBoundary` 로 이 모양으로 바꾼다.
 * 예시 응답 모드(NEXT_PUBLIC_API_MODE 가 live 가 아닐 때)는 예시 상권 6곳의 경계만 정적 파일
 * (lib/mock/dong-boundaries.json)에서 A38 형식으로 돌려준다(`sampleBoundaryResponse`). 원본은 DB `regions.boundary` 와
 * 같은 통계청 SGIS 경계(vuski/admdongkor ver20261001, CC BY 4.0)이고 꼭짓점을 줄여(약 4m 허용) 넣었다.
 * `dongBoundary` 는 예시 매장 생성(mock/stores.ts)처럼 동기로 필요한 예시 응답 쪽에서만 쓴다.
 */

export type LatLngPoint = { lat: number; lng: number };

export type DongBoundary = {
  dongCode: string;
  /** 예: 서울특별시 마포구 공덕동 */
  name: string;
  /** 경계 기준일 */
  version: string;
  /** 출처 표시 (CC BY 4.0) */
  source: string;
  /** 다각형들. 각 다각형은 바깥 고리 다음에 구멍 고리가 온다 */
  polygons: LatLngPoint[][][];
};

type RawBoundaries = {
  source: string;
  version: string;
  dongs: Record<string, { name: string; polygons: number[][][][] }>;
};

const RAW = boundaries as RawBoundaries;

/** 경계 API(A38) 응답을 화면 모양으로 바꾼다. GeoJSON 좌표는 `[경도, 위도]` 다 */
export function toDongBoundary(response: RegionBoundaryResponse): DongBoundary {
  return {
    dongCode: response.dong_code,
    name: `서울특별시 ${response.gu_name} ${response.dong_name}`,
    version: response.boundary_version,
    source: response.source,
    polygons: response.boundary.coordinates.map((polygon) =>
      polygon.map((ring) => ring.map(([lng, lat]) => ({ lat: lat ?? 0, lng: lng ?? 0 }))),
    ),
  };
}

/** 예시 응답 모드용 A38 응답. 정적 파일에 없는 동은 null (호출하는 쪽이 404 로 돌려준다) */
export function sampleBoundaryResponse(dongCode: string): RegionBoundaryResponse | null {
  const raw = RAW.dongs[dongCode];
  if (!raw) return null;
  const [, gu = "", dong = ""] = raw.name.split(" ");
  return {
    dong_code: dongCode,
    dong_name: dong,
    gu_name: gu,
    boundary_version: RAW.version,
    source: RAW.source,
    boundary: { type: "MultiPolygon", coordinates: raw.polygons },
  };
}

/** 예시 동의 경계(동기). 없으면 null. 예시 매장 생성 등 예시 응답 쪽에서만 쓴다 */
export function dongBoundary(dongCode: string): DongBoundary | null {
  const raw = RAW.dongs[dongCode];
  if (!raw) return null;
  return {
    dongCode,
    name: raw.name,
    version: RAW.version,
    source: RAW.source,
    polygons: raw.polygons.map((polygon) =>
      polygon.map((ring) => ring.map(([lng, lat]) => ({ lat: lat ?? 0, lng: lng ?? 0 }))),
    ),
  };
}

/** 경계를 모두 담는 사각형. 지도를 경계에 맞출 때 쓴다 */
export function boundaryBounds(boundary: DongBoundary): { south: number; west: number; north: number; east: number } {
  const points = boundary.polygons.flatMap((polygon) => polygon[0] ?? []);
  return {
    south: Math.min(...points.map((p) => p.lat)),
    north: Math.max(...points.map((p) => p.lat)),
    west: Math.min(...points.map((p) => p.lng)),
    east: Math.max(...points.map((p) => p.lng)),
  };
}

/** 점이 경계 안에 있는지 (짝홀 규칙, 구멍 포함). 매장이 이 행정동 안인지 볼 때 쓴다 */
export function isInsideBoundary(point: LatLngPoint, boundary: DongBoundary): boolean {
  const inRing = (ring: LatLngPoint[]) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i]!;
      const b = ring[j]!;
      if (
        a.lat > point.lat !== b.lat > point.lat &&
        point.lng < ((b.lng - a.lng) * (point.lat - a.lat)) / (b.lat - a.lat) + a.lng
      ) {
        inside = !inside;
      }
    }
    return inside;
  };
  return boundary.polygons.some(([outer, ...holes]) => outer !== undefined && inRing(outer) && !holes.some(inRing));
}

// ---------- 반경 원 ↔ 행정동 경계 전환 애니메이션 ----------

/** 전환에 쓰는 꼭짓점 수. 많을수록 매끄럽지만 매 프레임 다시 그리는 양이 는다 */
export const MORPH_POINTS = 96;

const METERS_PER_DEG_LAT = 111_320;

/** 위경도 두 점 사이 거리(m, 짧은 거리용 평면 근사) */
function distanceM(a: LatLngPoint, b: LatLngPoint): number {
  const cos = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot((b.lat - a.lat) * METERS_PER_DEG_LAT, (b.lng - a.lng) * METERS_PER_DEG_LAT * cos);
}

/** 경계에서 가장 큰 다각형의 바깥 고리. 전환은 이 고리 하나로 그린다 */
export function mainRing(boundary: DongBoundary): LatLngPoint[] {
  const rings = boundary.polygons.map((polygon) => polygon[0] ?? []);
  const perimeter = (ring: LatLngPoint[]) =>
    ring.reduce((sum, point, i) => sum + (i === 0 ? 0 : distanceM(ring[i - 1]!, point)), 0);
  return rings.reduce((best, ring) => (perimeter(ring) > perimeter(best) ? ring : best), rings[0] ?? []);
}

/** 고리를 둘레를 따라 같은 간격의 count 개 점으로 다시 찍는다 (닫는 점은 빼고) */
export function resampleRing(ring: readonly LatLngPoint[], count = MORPH_POINTS): LatLngPoint[] {
  if (ring.length < 2) return [...ring];
  const lengths = [0];
  for (let i = 1; i < ring.length; i++) lengths.push(lengths[i - 1]! + distanceM(ring[i - 1]!, ring[i]!));
  const total = lengths.at(-1)!;
  const result: LatLngPoint[] = [];
  let segment = 1;
  for (let k = 0; k < count; k++) {
    const target = (total * k) / count;
    while (segment < ring.length - 1 && lengths[segment]! < target) segment++;
    const start = lengths[segment - 1]!;
    const span = lengths[segment]! - start || 1;
    const t = Math.min(1, Math.max(0, (target - start) / span));
    const a = ring[segment - 1]!;
    const b = ring[segment]!;
    result.push({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t });
  }
  return result;
}

/**
 * 경계의 각 점을 중심에서 같은 방향으로 반경 거리만큼 떨어진 원 위 점으로 옮긴다.
 * 그래서 전환할 때 경계의 점마다 중심 방향으로 곧게 미끄러져 꼬이지 않는다.
 */
export function radialCircle(points: readonly LatLngPoint[], center: LatLngPoint, radiusM: number): LatLngPoint[] {
  const cos = Math.cos(center.lat * (Math.PI / 180));
  return points.map((point) => {
    const dy = (point.lat - center.lat) * METERS_PER_DEG_LAT;
    const dx = (point.lng - center.lng) * METERS_PER_DEG_LAT * cos;
    const length = Math.hypot(dx, dy) || 1;
    return {
      lat: center.lat + ((dy / length) * radiusM) / METERS_PER_DEG_LAT,
      lng: center.lng + ((dx / length) * radiusM) / (METERS_PER_DEG_LAT * cos),
    };
  });
}

/** 두 점 목록 사이를 t(0~1) 만큼 옮긴 모양 */
export function lerpRing(from: readonly LatLngPoint[], to: readonly LatLngPoint[], t: number): LatLngPoint[] {
  return from.map((point, i) => {
    const target = to[i] ?? point;
    return { lat: point.lat + (target.lat - point.lat) * t, lng: point.lng + (target.lng - point.lng) * t };
  });
}

/** 처음과 끝은 천천히, 가운데는 빠르게 (전환 곡선) */
export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/**
 * 사각형이 화면(여백을 뺀 크기)에 다 들어오는 가장 큰 배율. 지도를 부드럽게 옮길 목표 배율을 구할 때 쓴다.
 * 웹 메르카토르 기준(256px 타일)이며, 네이버지도 배율은 정수라 내림한다.
 */
export function zoomToFit(
  box: { south: number; west: number; north: number; east: number },
  view: { width: number; height: number },
  maxZoom = 21,
): number {
  const lat = (box.south + box.north) / 2;
  const cos = Math.cos(lat * (Math.PI / 180));
  const heightM = (box.north - box.south) * METERS_PER_DEG_LAT;
  const widthM = (box.east - box.west) * METERS_PER_DEG_LAT * cos;
  const metersPerPx = Math.max(heightM / Math.max(1, view.height), widthM / Math.max(1, view.width));
  if (metersPerPx <= 0) return maxZoom;
  const zoom = Math.log2((156_543.03392 * cos) / metersPerPx);
  return Math.min(maxZoom, Math.floor(zoom));
}
