import { apiRequest } from "./client";
import type { components } from "./schema";

/**
 * A42 GET /api/v1/stations/nearest (docs/api/openapi.yaml, SCRUM-364). 로그인 없이 쓴다.
 * 1,000m 안에 역이 없거나 역 자료가 없으면 `station` 이 null 이다. 서울 밖이면 400.
 */
export type NearestStation = components["schemas"]["NearestStation"];
export type NearestStationResponse = components["schemas"]["NearestStationResponse"];

export const getNearestStation = (point: { lat: number; lng: number }, signal?: AbortSignal) =>
  apiRequest<NearestStationResponse>("/api/v1/stations/nearest", {
    query: { lat: point.lat, lng: point.lng },
    signal,
  });
