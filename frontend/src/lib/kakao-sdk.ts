/**
 * 카카오맵 JavaScript SDK 로더와 이 앱이 쓰는 최소 타입 (SCRUM-94).
 * 지도는 네이버지도로 그리고, 카카오는 services 라이브러리(주소 검색·키워드 검색·좌표→주소)만 쓴다.
 * JavaScript 키는 브라우저에 노출되는 값이라 NEXT_PUBLIC_KAKAO_JS_KEY 로 받고, 카카오 개발자 콘솔에 웹 도메인을 등록해 제한한다.
 * REST API 키는 웹에 두지 않는다. 타입 패키지는 새 의존성이라 쓰지 않고 필요한 것만 적었다.
 */

export type KakaoStatus = "OK" | "ZERO_RESULT" | "ERROR";

type KakaoRegion = { address_name: string; region_1depth_name: string };

/** Geocoder.addressSearch 결과 한 건. x 는 경도, y 는 위도(WGS84) 문자열이다 */
export type KakaoAddress = {
  address_name: string;
  x: string;
  y: string;
  address: KakaoRegion | null;
  road_address: (KakaoRegion & { building_name: string }) | null;
};

/** Places.keywordSearch 결과 한 건 */
export type KakaoPlace = {
  id: string;
  place_name: string;
  /** "음식점 > 카페 > 커피전문점" 모양 */
  category_name: string;
  address_name: string;
  road_address_name: string;
  x: string;
  y: string;
};

/** Geocoder.coord2Address 결과 한 건 */
export type KakaoCoordAddress = {
  address: { address_name: string } | null;
  road_address: { address_name: string } | null;
};

type Callback<T> = (result: T[], status: KakaoStatus) => void;

export type KakaoGeocoderService = {
  addressSearch(query: string, callback: Callback<KakaoAddress>, options?: { size?: number }): void;
  coord2Address(lng: number, lat: number, callback: Callback<KakaoCoordAddress>): void;
};

export type KakaoPlacesService = {
  keywordSearch(query: string, callback: Callback<KakaoPlace>, options?: { size?: number }): void;
};

export type KakaoServices = {
  Geocoder: new () => KakaoGeocoderService;
  Places: new () => KakaoPlacesService;
};

declare global {
  interface Window {
    kakao?: { maps: { load(callback: () => void): void; services?: KakaoServices } };
  }
}

export function kakaoJsKey(): string | null {
  return process.env.NEXT_PUBLIC_KAKAO_JS_KEY || null;
}

let loading: Promise<KakaoServices> | null = null;

/** 스크립트를 한 번만 넣고 services 객체를 돌려준다. 실패하면 다음 호출에서 다시 시도한다 */
export function loadKakaoServices(appKey: string): Promise<KakaoServices> {
  if (typeof window === "undefined") return Promise.reject(new Error("브라우저에서만 쓸 수 있습니다"));
  if (window.kakao?.maps.services) return Promise.resolve(window.kakao.maps.services);
  loading ??= new Promise<KakaoServices>((resolve, reject) => {
    const script = document.createElement("script");
    // autoload=false 로 받아 kakao.maps.load 가 끝난 뒤에 services 를 쓴다
    script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(appKey)}&libraries=services&autoload=false`;
    script.async = true;
    script.onload = () => {
      const maps = window.kakao?.maps;
      if (!maps) {
        reject(new Error("카카오 SDK 로드 실패"));
        return;
      }
      maps.load(() => (maps.services ? resolve(maps.services) : reject(new Error("카카오 SDK 로드 실패"))));
    };
    script.onerror = () => reject(new Error("카카오 SDK 로드 실패"));
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}
