import type { GeocodeResult } from "@/lib/address/geocoder";
import type { SessionStorageLike } from "@/lib/session";

/**
 * 앱 분석창 `주소 검색` 창의 최근 검색 기록.
 * 검색해서 고른 곳(주소·상호 후보, 예시 모드에서는 예시 동)을 이 브라우저의 localStorage 에만 남기고 서버로 보내지 않는다.
 * 저장소를 못 쓰거나 값이 깨져 있으면 기록이 없는 것으로 본다.
 */
export const RECENT_AREA_STORAGE_KEY = "jcs.recent-area-search.v1";

/** 최근 기록은 이만큼만 남긴다 */
export const MAX_RECENT_AREAS = 5;

export type RecentPlace = Pick<GeocodeResult, "kind" | "name" | "address" | "lat" | "lng">;

export type RecentArea =
  /** 주소·상호 검색 후보 */
  | { type: "place"; label: string; place: RecentPlace }
  /** 예시 동 (카카오 키가 없는 예시 모드) */
  | { type: "area"; label: string; dongCode: string };

/** 같은 곳인지 가리는 키 */
export function recentKey(entry: RecentArea): string {
  return entry.type === "area" ? `area:${entry.dongCode}` : `place:${entry.place.address}:${entry.place.name ?? ""}`;
}

/** 맨 앞에 넣는다. 같은 곳은 앞으로 옮기고, MAX_RECENT_AREAS 개까지만 남긴다 */
export function addRecentArea(list: readonly RecentArea[], entry: RecentArea): RecentArea[] {
  const key = recentKey(entry);
  return [entry, ...list.filter((item) => recentKey(item) !== key)].slice(0, MAX_RECENT_AREAS);
}

export function removeRecentArea(list: readonly RecentArea[], key: string): RecentArea[] {
  return list.filter((item) => recentKey(item) !== key);
}

const isString = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function parseEntry(value: unknown): RecentArea | null {
  if (typeof value !== "object" || value === null) return null;
  const { type, label, dongCode, place } = value as Record<string, unknown>;
  if (!isString(label)) return null;
  if (type === "area") return isString(dongCode) ? { type, label, dongCode } : null;
  if (type !== "place" || typeof place !== "object" || place === null) return null;
  const { kind, name, address, lat, lng } = place as Record<string, unknown>;
  if ((kind !== "address" && kind !== "place") || !isString(address) || !isNumber(lat) || !isNumber(lng)) return null;
  return { type, label, place: { kind, address, lat, lng, ...(isString(name) && { name }) } };
}

/** 저장값을 기록으로 바꾼다. 형식이 틀린 항목은 버린다 */
export function parseRecentAreas(raw: string | null): RecentArea[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(parseEntry)
      .filter((entry): entry is RecentArea => entry !== null)
      .slice(0, MAX_RECENT_AREAS);
  } catch {
    return [];
  }
}

function defaultStorage(): SessionStorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function loadRecentAreas(storage: SessionStorageLike | null = defaultStorage()): RecentArea[] {
  try {
    return parseRecentAreas(storage?.getItem(RECENT_AREA_STORAGE_KEY) ?? null);
  } catch {
    return [];
  }
}

export function saveRecentAreas(list: readonly RecentArea[], storage: SessionStorageLike | null = defaultStorage()) {
  try {
    if (list.length === 0) storage?.removeItem(RECENT_AREA_STORAGE_KEY);
    else storage?.setItem(RECENT_AREA_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // 저장하지 못해도 검색은 그대로 쓴다
  }
}
