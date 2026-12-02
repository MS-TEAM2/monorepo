import { getGeocoder } from "@/lib/address/geocoder";
import { isMockMode } from "@/lib/api/mock";
import { resolveRegion, type RegionResolve } from "@/lib/api/regions";
import { mapPointToLatLng, type LatLng } from "@/lib/mock/startup/geo";
import type { Neighborhood, Point } from "@/lib/mock/startup/types";
import { locateInSample } from "@/lib/sample-location";

/** A04 로 찾은 행정동 이름. 관심 상권 이름으로 보여 준다 */
export type MapRegion = { dongName: string; guName: string };

/**
 * 예시 동(매장·요약 데이터의 기준)은 그대로 두고, 이름만 A04 로 찾은 행정동으로 바꾼다 (SCRUM-219).
 * 기준점(lat·lng)과 dongCode 는 예시 동 것을 써서 지도 위치와 예시 매장이 바뀌지 않는다.
 * 고른 위치의 위경도는 기준점이 아니라 pinCoords 에 둔다 (SCRUM-290).
 */
export function withRegion(base: Neighborhood, region: MapRegion): Neighborhood {
  if (base.shortName === region.dongName && base.gu === region.guName) return base;
  const guShort = region.guName.replace(/구$/, "");
  return {
    ...base,
    shortName: region.dongName,
    gu: region.guName,
    name: `${guShort} ${region.dongName}`,
    addr: `서울 ${region.guName} ${region.dongName}`,
  };
}

export type RegionLookup =
  | { kind: "found"; neighborhood: Neighborhood }
  /** 서울 밖이라 서비스하지 않는 곳 */
  | { kind: "outside" }
  /** A04 를 부르지 못했다. 이름을 바꾸지 않고 누른 위치만 쓴다 */
  | { kind: "failed" };

type Resolver = (lat: number, lng: number) => Promise<RegionResolve>;
/** 좌표의 주소. 얻지 못하면 null */
type Reverser = (lat: number, lng: number) => Promise<string | null>;

/** 주소를 얻지 못한 위치의 이름 (기획서 S02 `길게 누른 위치`) */
export function fallbackPinAddress(neighborhood: Pick<Neighborhood, "name">): string {
  return `${neighborhood.name} 선택 위치`;
}

/**
 * 예시 응답 모드에서는 상권 지도의 예시 동 중 가까운 곳 이름을 쓴다.
 * 공용 A04 예시 응답은 주소 검색용 예시 주소에서 고르므로 공덕동 한가운데도 다른 동으로 답한다.
 * 예시 동에서 멀면 찾지 못한 것으로 보고 이름을 바꾸지 않는다.
 */
export const resolveSampleMapRegion: Resolver = async (lat, lng) => {
  const found = locateInSample({ lat, lng });
  if (!found) throw new Error("예시 동 밖");
  const { dongCode, shortName, gu } = found.neighborhood;
  return { dong_code: dongCode, dong_name: shortName, gu_name: gu, supported: true };
};

function defaultResolver(): Resolver {
  return isMockMode() ? resolveSampleMapRegion : resolveRegion;
}

function defaultReverser(): Reverser {
  const geocoder = getGeocoder();
  return (lat, lng) => geocoder.reverse(lat, lng);
}

/**
 * 고른 위치의 위경도. 검색 결과·기기 위치처럼 실제 좌표가 있으면 그것을, 없으면 핀(예시 지도 px)을 바꿔 쓴다.
 * 핀은 0.1px(약 0.5m)로 반올림되고 예시 지도 가장자리 안쪽으로 당겨지므로, 실제 좌표가 있으면 핀에서 되돌리지 않는다 (SCRUM-290)
 */
export function pinLatLng(base: LatLng, pin: Point, coords?: LatLng): LatLng {
  return coords ? { lat: coords.lat, lng: coords.lng } : mapPointToLatLng(pin, base);
}

/**
 * 지도에서 누른 곳의 행정동을 A04 로 찾아 관심 상권 이름으로 쓴다.
 * 지도 클릭·지도에서 선택·길게 누르기·현재 위치·주소 검색이 함께 쓴다. 실제 API 모드에서만 A04 를 부른다.
 * coords 는 검색 결과·기기 위치의 실제 위경도다. 없으면 핀(예시 동 기준 지도 좌표)을 바꿔 쓴다.
 * 그 위경도를 pinCoords 로 붙여 진단 요청(A09)에 쓴다 (SCRUM-290).
 * 위치의 주소(pinAddress)는 검색으로 고른 주소를 쓰고, 없으면 카카오 좌표→주소 변환으로 얻는다(SCRUM-94).
 * 얻지 못하면 `행정동명 선택 위치`로 둔다. label 은 검색 후보로 고른 관심 상권 이름이다.
 */
export async function lookupRegion(
  base: Neighborhood,
  pin: Point,
  {
    address,
    label,
    coords,
    resolve = defaultResolver(),
    reverse = defaultReverser(),
  }: { address?: string; label?: string; coords?: LatLng; resolve?: Resolver; reverse?: Reverser } = {},
): Promise<RegionLookup> {
  const { lat, lng } = pinLatLng(base, pin, coords);
  const pinAddress = address ? Promise.resolve(address) : reverse(lat, lng).catch(() => null);
  let region: RegionResolve;
  try {
    region = await resolve(lat, lng);
  } catch {
    return { kind: "failed" };
  }
  if (!region.supported) return { kind: "outside" };
  if (!region.dong_name || !region.gu_name) return { kind: "failed" };
  const neighborhood = withRegion(base, { dongName: region.dong_name, guName: region.gu_name });
  return {
    kind: "found",
    neighborhood: {
      ...neighborhood,
      pinAddress: (await pinAddress) ?? fallbackPinAddress(neighborhood),
      // 지도에서 다시 고르면 이전 검색 이름을 지운다
      pinLabel: label,
      pinCoords: { lat, lng },
    },
  };
}

/** 관심 상권에 보여 줄 이름. 검색으로 고른 이름이 있으면 그것, 없으면 행정동 이름 */
export function areaLabel(neighborhood: Pick<Neighborhood, "shortName" | "pinLabel">): string {
  return neighborhood.pinLabel ?? neighborhood.shortName;
}

/** 검색 후보의 관심 상권 이름. 상호는 상호명, 주소는 `서울 OO구`를 뗀 주소 */
export function candidateLabel(item: { kind: "address" | "place"; name?: string; address: string }): string {
  if (item.kind === "place" && item.name) return item.name;
  return item.address.replace(/^서울(특별시)?\s+\S+구\s+/, "") || item.address;
}

export const OUTSIDE_REGION_MESSAGE = "서울 밖은 아직 분석할 수 없어요. 서울 안에서 골라 주세요.";
