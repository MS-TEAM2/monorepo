import { getNearestStation, type NearestStation } from "@/lib/api/stations";
import type { Store } from "@/lib/mock/startup/types";

/** 원천 역명은 `시청`, `서울역`처럼 섞여 있다. `역`으로 끝나지 않으면 붙인다 (API 명세서 A42) */
export function stationLabel(name: string): string {
  const trimmed = name.trim();
  return trimmed.endsWith("역") ? trimmed : `${trimmed}역`;
}

/**
 * 매장 정보 창의 지하철역 한 줄. 예: `시청역 · 230m · 도보 약 4분`.
 * 역이 없거나 값 하나라도 쓸 수 없으면 null 이고, 화면은 줄 전체를 숨긴다.
 * 도보 분은 분당 67m로 본 추정치라 `약`을 붙인다.
 */
export function nearestStationLine(station: NearestStation | null | undefined): string | null {
  if (!station) return null;
  const { name, distance_m: distance, walk_minutes: minutes } = station;
  if (!name?.trim() || !Number.isFinite(distance) || distance < 0 || !Number.isFinite(minutes) || minutes < 1) {
    return null;
  }
  return `${stationLabel(name)} · ${distance.toLocaleString("ko-KR")}m · 도보 약 ${minutes}분`;
}

/** A42 를 부를 좌표. 폐업 매장(위치만 공개)과 좌표가 없는 예시 매장은 null 이라 부르지 않는다 */
export function stationQueryPoint(store: Store): { lat: number; lng: number } | null {
  if (store.status !== "active") return null;
  const { lat, lng } = store;
  return typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng)
    ? { lat, lng }
    : null;
}

/**
 * 좌표의 지하철역 줄을 불러온다. 역이 없거나 실패하면 null 이다.
 * 보조 정보라 오류 안내를 띄우지 않고 줄만 숨긴다. 취소(AbortError)도 null 로 끝낸다.
 */
export async function loadNearestStationLine(
  point: { lat: number; lng: number },
  { signal, fetchStation = getNearestStation }: { signal?: AbortSignal; fetchStation?: typeof getNearestStation } = {},
): Promise<string | null> {
  try {
    const { station } = await fetchStation(point, signal);
    return nearestStationLine(station);
  } catch {
    return null;
  }
}
