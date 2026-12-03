import type { CountValue } from "@/lib/api/areas";
import { ApiError } from "@/lib/api/errors";
import { defineMock } from "@/lib/api/mock";
import type { StoreItem, StoreList } from "@/lib/api/stores";
import { dongBoundary, isInsideBoundary } from "@/lib/dong-boundary";
import { offsetToLatLng } from "@/lib/explore";
import { resolveSampleRegion } from "@/lib/mock/regions";
import { STORE_NAMES } from "@/lib/mock/startup/data";
import { CATEGORY_IDS } from "@/lib/routes";

/** 1km 반경 기준 업종별 예시 매장 수. 실제 분포가 아니라 화면 확인용 값이다 */
const SAMPLE_COUNT_PER_KM: Record<string, number> = {
  korean: 260,
  chinese: 60,
  japanese: 70,
  western: 50,
  bakery: 40,
  fastfood: 45,
  snack: 80,
  pub_chicken: 120,
  cafe: 330,
};

const MAX_LIMIT = 1000;
export const SAMPLE_STORES_BASE_DATE = "2026-11-22";
/** 영업 중 매장 대비 최근 1년 폐업 매장 비율(화면 확인용). 폐업 매장은 exact 일 때 최대 500건만 준다 */
const CLOSED_RATE = 0.12;
/** 최근 1년 개업 수를 영업 중 매장 수에서 어림잡는 비율(예시 응답용) */
const OPENED_RATE = 0.15;
const MAX_CLOSED_ITEMS = 500;
/** 행정동 조회는 반경을 무시하므로 예시는 중심 1km 안에 만든 매장 중 경계 안만 남긴다 */
const DONG_SAMPLE_RADIUS = 1000;

/** 5건 미만은 정확한 값을 주지 않는다 (API 명세서 A05·A07) */
export function toCountValue(count: number): CountValue {
  return count >= 5
    ? { status: "exact", count, display: count.toLocaleString("ko-KR") }
    : { status: "masked", count: null, display: "5건 미만" };
}

/** 시안(SCRUM-191)처럼 업종별 상호명에 동 이름을 붙인다. 이름 목록을 넘으면 `N호점`을 붙인다 */
function sampleStoreName(category: string, index: number, place: string): string {
  const names = STORE_NAMES[category] ?? STORE_NAMES.cafe ?? [];
  const base = names[index % names.length] ?? "가게";
  const round = Math.floor(index / Math.max(1, names.length));
  return round === 0 ? `${base} ${place}점` : `${base} ${place}${round + 1}호점`;
}

/** YYYY-MM-DD 날짜에서 며칠 전 날짜 */
function daysBefore(date: string, days: number): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - days);
  return day.toISOString().slice(0, 10);
}

/** 같은 위치·조건이면 항상 같은 예시 매장이 나오도록 하는 난수 */
function seededRandom(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/**
 * A05 예시 응답. 중심 주변에 업종별 예시 매장을 흩어 놓고 가까운 순으로 돌려준다.
 * 영업 중 매장 뒤에 최근 1년 폐업 매장을 붙인다. 폐업이 5건 미만(masked)이면 폐업 매장은 넣지 않는다.
 * `dongCode` 가 있으면 반경을 무시하고 그 행정동 경계 안만 돌려준다(예시 경계가 없는 동은 404).
 */
export function sampleStores(
  lat: number,
  lng: number,
  radius: number,
  categories: string[],
  limit: number,
  dongCode?: string,
): StoreList {
  const boundary = dongCode === undefined ? null : dongBoundary(dongCode);
  if (dongCode !== undefined && boundary === null) throw new ApiError("not_found", 404, "not_found");
  const reach = boundary ? DONG_SAMPLE_RADIUS : radius;
  const place = resolveSampleRegion(lat, lng).dong_name ?? "";
  const inScope = (point: { lat: number; lng: number }) => boundary === null || isInsideBoundary(point, boundary);

  const open: StoreItem[] = [];
  const closed: StoreItem[] = [];
  for (const category of categories) {
    const random = seededRandom(`${lat.toFixed(3)},${lng.toFixed(3)},${category}`);
    const count = Math.round((SAMPLE_COUNT_PER_KM[category] ?? 50) * (reach / 1000) ** 2 * (0.6 + random() * 0.8));
    for (let i = 0; i < count; i++) {
      const distance = reach * Math.sqrt(random());
      const angle = random() * Math.PI * 2;
      const point = offsetToLatLng({ lat, lng }, Math.cos(angle) * distance, Math.sin(angle) * distance);
      const licensedYear = 2005 + Math.floor(random() * 21);
      if (!inScope(point)) continue;
      open.push({
        id: `sample:${category}-${i + 1}`,
        name: sampleStoreName(category, i, place),
        category_id: category,
        licensed_year: licensedYear,
        lat: point.lat,
        lng: point.lng,
        distance_m: Math.round(distance),
        status: "open",
        closed_on: null,
      });
    }
    // 폐업 매장은 영업 중 매장과 다른 난수로 만들어, 영업 중 매장이 같은 조건에서 바뀌지 않게 한다
    const closedRandom = seededRandom(`${lat.toFixed(3)},${lng.toFixed(3)},${category},closed`);
    const closedCount = Math.round(count * CLOSED_RATE);
    for (let i = 0; i < closedCount; i++) {
      const distance = reach * Math.sqrt(closedRandom());
      const angle = closedRandom() * Math.PI * 2;
      const point = offsetToLatLng({ lat, lng }, Math.cos(angle) * distance, Math.sin(angle) * distance);
      const closedOn = daysBefore(SAMPLE_STORES_BASE_DATE, Math.floor(closedRandom() * 365));
      const licensedYear = 2000 + Math.floor(closedRandom() * 25);
      if (!inScope(point)) continue;
      closed.push({
        id: `sample:${category}-closed-${i + 1}`,
        name: `예시 폐업 매장 ${i + 1}`,
        category_id: category,
        licensed_year: licensedYear,
        lat: point.lat,
        lng: point.lng,
        distance_m: Math.round(distance),
        status: "closed",
        closed_on: closedOn,
      });
    }
  }
  const byDistance = (a: StoreItem, b: StoreItem) => a.distance_m - b.distance_m || a.id.localeCompare(b.id);
  open.sort(byDistance);
  closed.sort(byDistance);
  const returned = open.slice(0, limit);
  const closed1y = toCountValue(closed.length);
  const opened1y = toCountValue(Math.round(open.length * OPENED_RATE));
  return {
    total: open.length,
    returned: returned.length,
    truncated: open.length > limit,
    category_counts: categories.map((category) => ({
      category_id: category,
      count: open.filter((item) => item.category_id === category).length,
    })),
    opened_1y: opened1y,
    closed_1y: closed1y,
    base_date: SAMPLE_STORES_BASE_DATE,
    items: closed1y.status === "exact" ? [...returned, ...closed.slice(0, MAX_CLOSED_ITEMS)] : returned,
  };
}

defineMock("GET", "/api/v1/stores", ({ query }) => {
  const lat = Number(query.get("lat"));
  const lng = Number(query.get("lng"));
  const radius = Number(query.get("radius") ?? 500);
  const limit = Number(query.get("limit") ?? MAX_LIMIT);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || ![150, 300, 500, 1000].includes(radius)) {
    throw new ApiError("validation", 422, "validation_error");
  }
  if (!resolveSampleRegion(lat, lng).supported) throw new ApiError("validation", 400, "out_of_service_area");
  const requested = query.getAll("category").filter((c) => (CATEGORY_IDS as readonly string[]).includes(c));
  return sampleStores(
    lat,
    lng,
    radius,
    requested.length ? requested : [...CATEGORY_IDS],
    Math.min(MAX_LIMIT, Math.max(1, limit)),
    query.get("dong_code") ?? undefined,
  );
});
