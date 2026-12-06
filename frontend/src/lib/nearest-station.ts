import { getNearestStation, type NearestStation } from "@/lib/api/stations";
import type { Store } from "@/lib/mock/startup/types";

/**
 * 화면에 보일 역 이름. 원천 역명은 `시청`, `서울역`, `양재(서초구청)`처럼 섞여 있다(API 명세서 A42).
 * 괄호 부제는 375px 한 줄에 거리·도보 분을 남기려고 빼고, `역`으로 끝나지 않으면 붙인다.
 * 예: `시청` → `시청역`, `양재(서초구청)` → `양재역`, `서울역` → `서울역`
 */
export function stationLabel(name: string): string {
  const trimmed = name.trim();
  const main = trimmed.split("(")[0].trim() || trimmed;
  return main.endsWith("역") ? main : `${main}역`;
}

/** 매장 정보 창의 지하철역 줄. 이름은 길면 말줄임하고 거리·도보 분은 늘 보이도록 나눠 둔다 */
export type StationLine = { label: string; detail: string; text: string };

/**
 * 예: `{ label: "시청역", detail: "230m · 도보 약 4분", text: "시청역 · 230m · 도보 약 4분" }`.
 * 역이 없거나 값 하나라도 쓸 수 없으면 null 이고, 화면은 줄 전체를 숨긴다.
 * 도보 분은 분당 67m로 본 추정치라 `약`을 붙인다.
 */
export function nearestStationLine(station: NearestStation | null | undefined): StationLine | null {
  if (!station) return null;
  const { name, distance_m: distance, walk_minutes: minutes } = station;
  if (!name?.trim() || !Number.isFinite(distance) || distance < 0 || !Number.isFinite(minutes) || minutes < 1) {
    return null;
  }
  const label = stationLabel(name);
  const detail = `${distance.toLocaleString("ko-KR")}m · 도보 약 ${minutes}분`;
  return { label, detail, text: `${label} · ${detail}` };
}

/** A42 를 부를 좌표. 폐업 매장과 좌표가 없는 예시 매장은 null 이라 부르지 않는다(역 줄은 영업 매장만) */
export function stationQueryPoint(store: Store): { lat: number; lng: number } | null {
  if (store.status !== "active") return null;
  const { lat, lng } = store;
  return typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng)
    ? { lat, lng }
    : null;
}

/**
 * 지하철역 줄을 불러온 결과. 화면은 결과마다 다르게 그린다(SCRUM-364 후속).
 * - found: 역 이름·거리·도보 분을 보여 준다.
 * - none: 1km 안에 역이 없다(또는 역 자료가 없다). 줄을 숨기면 아래 칸이 위로 튀므로 같은 자리에 `역 없음`을 적는다.
 * - failed: 부르지 못했다(서울 밖 400·서버 오류·취소). 보조 정보라 오류 안내 없이 줄만 접는다.
 */
export type StationResult = { status: "found"; line: StationLine } | { status: "none" } | { status: "failed" };

/** 불러온 결과를 좌표별로 기억해 같은 매장을 다시 열면 바로 보여 준다. 실패는 기억하지 않아 다음에 다시 부른다 */
const stationCache = new Map<string, StationResult>();
/** 지도를 오래 돌아다녀도 메모리가 계속 늘지 않게 오래된 것부터 지운다 */
const STATION_CACHE_LIMIT = 300;

/** 소수 6자리(약 10cm)로 맞춰 같은 매장 좌표가 같은 열쇠가 되게 한다 */
const stationCacheKey = (point: { lat: number; lng: number }) => `${point.lat.toFixed(6)},${point.lng.toFixed(6)}`;

/** 이미 불러온 결과. 없으면 undefined 라 화면은 자리 표시(스켈레톤)를 보여 주고 불러온다 */
export function peekNearestStation(point: { lat: number; lng: number }): StationResult | undefined {
  return stationCache.get(stationCacheKey(point));
}

/** 테스트에서 기억해 둔 결과를 비운다 */
export function clearNearestStationCache(): void {
  stationCache.clear();
}

/**
 * 좌표의 지하철역 줄을 불러온다. 이미 불러온 좌표면 서버를 부르지 않고 기억해 둔 결과를 준다.
 * 보조 정보라 오류를 던지지 않고 failed 로 끝낸다. 취소(AbortError)도 failed 다.
 */
export async function loadNearestStation(
  point: { lat: number; lng: number },
  { signal, fetchStation = getNearestStation }: { signal?: AbortSignal; fetchStation?: typeof getNearestStation } = {},
): Promise<StationResult> {
  const key = stationCacheKey(point);
  const cached = stationCache.get(key);
  if (cached) return cached;
  try {
    const { station } = await fetchStation(point, signal);
    const line = nearestStationLine(station);
    const result: StationResult = line ? { status: "found", line } : { status: "none" };
    if (stationCache.size >= STATION_CACHE_LIMIT) {
      const oldest = stationCache.keys().next().value;
      if (oldest !== undefined) stationCache.delete(oldest);
    }
    stationCache.set(key, result);
    return result;
  } catch {
    return { status: "failed" };
  }
}
