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
 * 좌표의 지하철역 줄을 불러온다. 역이 없거나 실패하면 null 이다.
 * 보조 정보라 오류 안내를 띄우지 않고 줄만 숨긴다. 취소(AbortError)도 null 로 끝낸다.
 */
export async function loadNearestStationLine(
  point: { lat: number; lng: number },
  { signal, fetchStation = getNearestStation }: { signal?: AbortSignal; fetchStation?: typeof getNearestStation } = {},
): Promise<StationLine | null> {
  try {
    const { station } = await fetchStation(point, signal);
    return nearestStationLine(station);
  } catch {
    return null;
  }
}
