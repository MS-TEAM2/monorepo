import type { CountValue } from "./areas";
import { apiRequest } from "./client";

/**
 * A05 GET /api/v1/stores (Notion API 명세서 4장, 12/2 폐업 매장·dong_code 추가: SCRUM-299·SCRUM-294).
 * 로그인 없이 쓴다. `docs/api/openapi.yaml`에는 SCRUM-299가 머지돼야 올라오므로 명세서대로 적었다.
 * openapi.yaml 이 갱신되면 생성 타입으로 바꾼다.
 */
export type StoreStatus = "open" | "closed";

export type StoreItem = {
  /** `source:관리번호` */
  id: string;
  name: string | null;
  category_id: string;
  licensed_year: number | null;
  lat: number;
  lng: number;
  distance_m: number;
  status: StoreStatus;
  /** 폐업일(YYYY-MM-DD). 영업 중이면 null */
  closed_on: string | null;
};

/**
 * `total`·`returned`·`truncated`·`category_counts` 는 영업 중 매장만 센다.
 * `closed_1y` 가 exact 일 때만 `items` 에 폐업 매장이 들어 있다(영업 중 뒤에, 가까운 순, 최대 500건).
 */
export type StoreList = {
  total: number;
  returned: number;
  truncated: boolean;
  category_counts: { category_id: string; count: number }[];
  /** 조회 범위(`dong_code` 면 행정동 경계, 아니면 반경) 안 최근 1년 개업 수. 지금 폐업했어도 센다. 5건 미만이면 masked */
  opened_1y: CountValue;
  closed_1y: CountValue;
  base_date: string | null;
  items: StoreItem[];
};

/** `dongCode` 가 있으면 `radius` 는 무시하고 그 행정동 경계 안을 조회한다. 없는 동이면 404 */
export type StoreQuery = {
  lat: number;
  lng: number;
  radius: number;
  categories: readonly string[];
  limit?: number;
  dongCode?: string;
};

export const listStores = (query: StoreQuery, signal?: AbortSignal) =>
  apiRequest<StoreList>("/api/v1/stores", {
    query: {
      lat: query.lat,
      lng: query.lng,
      radius: query.radius,
      category: query.categories,
      limit: query.limit,
      dong_code: query.dongCode,
    },
    signal,
  });
