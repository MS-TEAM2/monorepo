import { apiRequest } from "./client";
import type { components } from "./schema";

/**
 * A04 GET /api/v1/regions/resolve 응답 (Notion API 명세서 4장).
 * openapi.yaml 에 아직 없어 명세서대로 적었다. BE가 명세를 올리면 생성 타입으로 바꾼다.
 * 서울 밖이면 supported: false 이고 나머지는 null 이다.
 */
export type RegionResolve = {
  dong_code: string | null;
  dong_name: string | null;
  gu_name: string | null;
  supported: boolean;
};

export const resolveRegion = (lat: number, lng: number) =>
  apiRequest<RegionResolve>("/api/v1/regions/resolve", { query: { lat, lng } });

/**
 * A38 GET /api/v1/regions/{dong_code}/boundary (로그인 없음). 현재 행정동 경계를 GeoJSON MultiPolygon 으로 준다.
 * 없는 동은 404, 8자리 숫자가 아니면 422. 응답은 하루 캐시할 수 있다. 타입은 openapi.yaml 에서 생성한 것이다.
 */
export type RegionBoundaryResponse = components["schemas"]["RegionBoundaryResponse"];

export const getRegionBoundary = (dongCode: string, signal?: AbortSignal) =>
  apiRequest<RegionBoundaryResponse>(`/api/v1/regions/${encodeURIComponent(dongCode)}/boundary`, { signal });
