import type { RadiusM } from "@/lib/mock/startup/types";

/**
 * 네이버지도 JS v3 로더와 이 앱이 쓰는 최소 타입.
 * Client ID 는 브라우저에 노출되는 값이라 NEXT_PUBLIC_NAVER_MAP_CLIENT_ID 로 받고, NCP 콘솔에 웹 서비스 URL 을 등록해 제한한다.
 * Client Secret 은 웹에 두지 않는다. 타입 패키지는 새 의존성이라 쓰지 않고 필요한 것만 적었다.
 */

/** 반경 원이 화면에 들어오는 확대 단계 */
export const ZOOM_FOR_RADIUS: Record<RadiusM, number> = { 150: 17, 300: 16, 500: 15, 1000: 14 };

const FLY_MAX_ZOOM = 18;

/** 날아간 뒤의 배율 기준. 없으면(GPS) 한 단계 이상 확대, radius 는 반경이 들어오는 배율, keep 은 보던 배율 그대로 */
export type FlyFit = "radius" | "keep";

export function flyZoom(current: number, radiusM: RadiusM, fit?: FlyFit): number {
  if (fit === "keep") return current;
  if (fit === "radius") return ZOOM_FOR_RADIUS[radiusM];
  return Math.min(FLY_MAX_ZOOM, Math.max(current + 1, ZOOM_FOR_RADIUS[radiusM]));
}

export type NLatLng = { lat(): number; lng(): number };
export type NPoint = { x: number; y: number };

export type NMap = {
  setCenter(center: NLatLng): void;
  /** 부드럽게 옮긴다 */
  panTo(center: NLatLng): void;
  getCenter(): NLatLng;
  setZoom(zoom: number, effect?: boolean): void;
  getZoom(): number;
  /** 확대·이동을 함께 움직이며 옮긴다. duration 은 ms */
  morph(coord: NLatLng, zoom?: number, transition?: { duration?: number }): void;
  getProjection(): { fromCoordToOffset(coord: NLatLng): NPoint };
  /** 지도 화면 크기(px) */
  getSize(): { width: number; height: number };
  /** 사각형이 화면에 들어오게 옮기고 확대한다. margin 은 가장자리 여백(px) */
  fitBounds(bounds: NLatLngBounds, margin?: { top: number; right: number; bottom: number; left: number }): void;
  destroy(): void;
};

export type NOverlay = { setMap(map: NMap | null): void };
export type NCircle = NOverlay & { setCenter(center: NLatLng): void; setRadius(radius: number): void };
export type NPolygon = NOverlay & {
  /** 꼭짓점을 바꾼다. 반경 원 ↔ 행정동 경계 전환 애니메이션에서 매 프레임 부른다 */
  setPaths(paths: NLatLng[][]): void;
};
export type NLatLngBounds = object;
export type NMarker = NOverlay & {
  setPosition(position: NLatLng): void;
  /** 마커를 지우지 않고 모양만 바꾼다 */
  setIcon(icon: { content: string; anchor: NPoint }): void;
  setZIndex(zIndex: number): void;
  setClickable(clickable: boolean): void;
  setTitle(title: string): void;
};
export type NListener = object;

export type NaverMapsNS = {
  LatLng: new (lat: number, lng: number) => NLatLng;
  Point: new (x: number, y: number) => NPoint;
  Map: new (
    element: HTMLElement,
    options: {
      center: NLatLng;
      zoom: number;
      zoomControl?: boolean;
      scaleControl?: boolean;
      mapDataControl?: boolean;
      logoControlOptions?: { position: number };
    },
  ) => NMap;
  /** 컨트롤 위치 값. 쓰는 것만 적었다 */
  Position: { RIGHT_CENTER: number };
  Marker: new (options: {
    position: NLatLng;
    map: NMap;
    icon?: { content: string; anchor: NPoint };
    title?: string;
    zIndex?: number;
    clickable?: boolean;
  }) => NMarker;
  Circle: new (options: {
    map: NMap;
    center: NLatLng;
    radius: number;
    strokeColor: string;
    strokeOpacity: number;
    strokeWeight: number;
    strokeStyle: string;
    fillColor: string;
    fillOpacity: number;
    clickable?: boolean;
  }) => NCircle;
  /** 행정동 경계. paths 는 바깥 고리 다음에 구멍 고리 */
  Polygon: new (options: {
    map: NMap;
    paths: NLatLng[][];
    strokeColor: string;
    strokeOpacity: number;
    strokeWeight: number;
    strokeStyle: string;
    fillColor: string;
    fillOpacity: number;
    clickable?: boolean;
  }) => NPolygon;
  LatLngBounds: new (southWest: NLatLng, northEast: NLatLng) => NLatLngBounds;
  Event: {
    addListener(target: object, name: string, handler: (event: { coord?: NLatLng }) => void): NListener;
    removeListener(listener: NListener): void;
  };
};

declare global {
  interface Window {
    naver?: { maps: NaverMapsNS };
    /** 네이버지도가 Client ID 인증에 실패하면 부르는 함수 (등록하지 않은 웹 서비스 URL 등) */
    navermap_authFailure?: () => void;
  }
}

type FailureListener = () => void;
const authFailureListeners = new Set<FailureListener>();

/** 인증 실패를 알림받는다. 해제 함수를 돌려준다 */
export function onNaverAuthFailure(listener: FailureListener): () => void {
  authFailureListeners.add(listener);
  return () => authFailureListeners.delete(listener);
}

export function naverMapClientId(): string | null {
  return process.env.NEXT_PUBLIC_NAVER_MAP_CLIENT_ID || null;
}

let loading: Promise<NaverMapsNS> | null = null;

/** 스크립트를 한 번만 넣고 네이버지도 객체를 돌려준다. 실패하면 다음 호출에서 다시 시도한다 */
export function loadNaverMaps(clientId: string): Promise<NaverMapsNS> {
  if (typeof window === "undefined") return Promise.reject(new Error("브라우저에서만 쓸 수 있습니다"));
  if (window.naver?.maps) return Promise.resolve(window.naver.maps);
  window.navermap_authFailure = () => authFailureListeners.forEach((listener) => listener());
  loading ??= new Promise<NaverMapsNS>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${encodeURIComponent(clientId)}`;
    script.async = true;
    script.onload = () => (window.naver?.maps ? resolve(window.naver.maps) : reject(new Error("네이버지도 로드 실패")));
    script.onerror = () => reject(new Error("네이버지도 로드 실패"));
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

/** 지도 객체에 넘길 색. 컴포넌트에 색을 직접 쓰지 않도록 globals.css 토큰을 읽는다 */
export function cssToken(name: string): string {
  if (typeof window === "undefined") return "";
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
