import {
  kakaoJsKey,
  loadKakaoServices,
  type KakaoAddress,
  type KakaoCoordAddress,
  type KakaoPlace,
  type KakaoServices,
  type KakaoStatus,
} from "@/lib/kakao-sdk";

import { SAMPLE_PLACES } from "./sample-places";

/**
 * 주소·상호 검색 후보 (기획서 S02 `주소·상호 검색`).
 * address 는 화면에 보여 주고 진단으로 넘기는 주소다. 상호 후보도 위치를 옮기는 데만 쓴다.
 */
export type GeocodeResult = {
  address: string;
  lat: number;
  lng: number;
  /** 주소 후보인지 상호 후보인지. 화면에서 구분해 보여 준다 */
  kind: "address" | "place";
  /** 상호 후보의 이름 */
  name?: string;
  /** 주소 후보는 지번 주소, 상호 후보는 카카오 분류 */
  detail?: string;
};

export type Geocoder = {
  /** 예시 검색기면 true. 화면은 `예시 데이터`를 표시한다 */
  readonly isSample: boolean;
  search(query: string, signal?: AbortSignal): Promise<GeocodeResult[]>;
  /** 좌표의 주소. 얻지 못하면 null */
  reverse(lat: number, lng: number): Promise<string | null>;
};

/** 후보는 주소·상호를 합쳐 최대 10개 */
export const MAX_CANDIDATES = 10;
/** 이 글자 수 이상 입력해야 조회한다 */
export const MIN_QUERY_LENGTH = 2;

function normalize(text: string): string {
  return text.replace(/\s+/g, "").toLowerCase();
}

export function isSeoulAddress(address: string): boolean {
  return address.startsWith("서울");
}

/** 서울 후보를 앞으로 옮긴다. 같은 쪽 안에서는 카카오 순서를 지킨다 */
function seoulFirst<T extends { address: string }>(items: readonly T[]): T[] {
  return [...items.filter((i) => isSeoulAddress(i.address)), ...items.filter((i) => !isSeoulAddress(i.address))];
}

function toNumber(value: string): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 카카오 주소 검색 결과를 후보로 바꾼다. 도로명이 있으면 도로명을, 지번은 detail 로 둔다 */
export function fromKakaoAddress(item: KakaoAddress): GeocodeResult | null {
  const lat = toNumber(item.y);
  const lng = toNumber(item.x);
  if (lat === null || lng === null) return null;
  const road = item.road_address?.address_name;
  const jibun = item.address?.address_name;
  const address = road || jibun || item.address_name;
  return { kind: "address", address, lat, lng, ...(road && jibun ? { detail: jibun } : {}) };
}

/** 카카오 키워드 검색 결과를 후보로 바꾼다. 분류는 마지막 단계만 쓴다 ("음식점 > 카페" → "카페") */
export function fromKakaoPlace(item: KakaoPlace): GeocodeResult | null {
  const lat = toNumber(item.y);
  const lng = toNumber(item.x);
  if (lat === null || lng === null) return null;
  const category = item.category_name.split(">").pop()?.trim();
  return {
    kind: "place",
    name: item.place_name,
    address: item.road_address_name || item.address_name,
    lat,
    lng,
    ...(category ? { detail: category } : {}),
  };
}

/**
 * 주소 후보를 먼저, 상호 후보를 뒤에 두어 최대 10개로 자른다. 각각 서울 후보를 앞에 둔다.
 * 같은 주소가 겹치면 하나만 남긴다.
 */
export function mergeCandidates(
  addresses: readonly GeocodeResult[],
  places: readonly GeocodeResult[],
  max = MAX_CANDIDATES,
): GeocodeResult[] {
  const seen = new Set<string>();
  const merged: GeocodeResult[] = [];
  for (const item of [...seoulFirst(addresses), ...seoulFirst(places)]) {
    const key = `${item.kind}|${item.name ?? ""}|${item.address}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
    if (merged.length >= max) break;
  }
  return merged;
}

/** 카카오 콜백을 Promise 로 바꾼다. 결과 없음은 빈 배열, 오류는 실패다 */
function settle<T>(run: (callback: (result: T[], status: KakaoStatus) => void) => void): Promise<T[]> {
  return new Promise((resolve, reject) => {
    run((result, status) => {
      if (status === "OK") resolve(result);
      else if (status === "ZERO_RESULT") resolve([]);
      else reject(new Error("카카오 검색 실패"));
    });
  });
}

function abortError(): Error {
  return new DOMException("검색을 취소했습니다", "AbortError");
}

/**
 * 카카오 검색기. 카카오는 자동완성 전용 API가 없어 주소 검색과 키워드 검색을 함께 불러 후보를 만든다.
 * 한쪽만 실패하면 다른 쪽 결과를 쓰고, 둘 다 실패하면 실패로 돌려준다.
 * 카카오 요청 자체는 취소할 수 없으므로 signal 이 취소되면 결과를 버린다.
 */
export function createKakaoGeocoder(load: () => Promise<KakaoServices>): Geocoder {
  return {
    isSample: false,
    async search(query, signal) {
      const text = query.trim();
      if (text.length < MIN_QUERY_LENGTH) return [];
      const services = await load();
      if (signal?.aborted) throw abortError();
      const geocoder = new services.Geocoder();
      const places = new services.Places();
      const [addressResult, placeResult] = await Promise.allSettled([
        settle<KakaoAddress>((cb) => geocoder.addressSearch(text, cb, { size: MAX_CANDIDATES })),
        settle<KakaoPlace>((cb) => places.keywordSearch(text, cb, { size: 15 })),
      ]);
      if (signal?.aborted) throw abortError();
      if (addressResult.status === "rejected" && placeResult.status === "rejected") throw addressResult.reason;
      const addresses = addressResult.status === "fulfilled" ? addressResult.value : [];
      const found = placeResult.status === "fulfilled" ? placeResult.value : [];
      return mergeCandidates(
        addresses.map(fromKakaoAddress).filter((r): r is GeocodeResult => r !== null),
        found.map(fromKakaoPlace).filter((r): r is GeocodeResult => r !== null),
      );
    },
    async reverse(lat, lng) {
      try {
        const services = await load();
        const geocoder = new services.Geocoder();
        const [first] = await settle<KakaoCoordAddress>((cb) => geocoder.coord2Address(lng, lat, cb));
        return first?.road_address?.address_name || first?.address?.address_name || null;
      } catch {
        return null;
      }
    },
  };
}

/** 예시 주소 목록에서 찾는 검색기. 카카오 JavaScript 키가 없을 때 쓴다 */
export const sampleGeocoder: Geocoder = {
  isSample: true,
  async search(query) {
    const needle = normalize(query);
    if (needle.length < MIN_QUERY_LENGTH) return [];
    return SAMPLE_PLACES.filter(
      (place) =>
        normalize(place.address).includes(needle) ||
        place.keywords.some((keyword) => normalize(keyword).includes(needle)),
    )
      .slice(0, 5)
      .map(({ address, lat, lng }) => ({ kind: "address" as const, address, lat, lng }));
  },
  async reverse() {
    return null;
  },
};

let kakaoGeocoder: Geocoder | null = null;

/** 화면이 쓰는 검색기. 카카오 JavaScript 키가 있으면 카카오, 없으면 예시 검색기 */
export function getGeocoder(): Geocoder {
  const key = kakaoJsKey();
  if (!key) return sampleGeocoder;
  kakaoGeocoder ??= createKakaoGeocoder(() => loadKakaoServices(key));
  return kakaoGeocoder;
}
