import { getGeocoder } from "@/lib/address/geocoder";
import { rememberDongCodeAt } from "@/lib/dong-at-point";
import { loadDongBoundary } from "@/lib/dong-boundary-loader";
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

/** 주소의 대표 좌표(카카오 주소 검색). 건물 주소면 건물 좌표다. 찾지 못하면 null */
export type AddressLocator = (address: string) => Promise<LatLng | null>;

function defaultLocator(): AddressLocator {
  const geocoder = getGeocoder();
  return async (address) => {
    const [first] = (await geocoder.search(address)).filter((item) => item.kind === "address");
    return first ? { lat: first.lat, lng: first.lng } : null;
  };
}

/** 누른 곳에서 이보다 먼 건물 좌표는 쓰지 않는다. 큰 단지·넓은 필지에서 엉뚱한 곳으로 옮겨 가지 않게 한다 */
export const BUILDING_SNAP_MAX_M = 100;

function distanceM(a: LatLng, b: LatLng): number {
  const north = (a.lat - b.lat) * 111_320;
  const east = (a.lng - b.lng) * 111_320 * Math.cos((b.lat * Math.PI) / 180);
  return Math.sqrt(north * north + east * east);
}

/**
 * 지도·현재 위치로 고른 곳을 그 주소의 건물 좌표로 맞춘다 (SCRUM-301).
 * 생존 모델의 `같은 자리 이력`은 좌표 2m 안의 인허가만 세는데, 인허가 좌표는 건물 좌표라
 * 누른 좌표를 그대로 보내면 거의 항상 이력이 없는 것으로 계산된다. 주소 검색 후보는 이미 건물 좌표라 맞추지 않는다.
 * 주소의 좌표를 얻지 못하거나 누른 곳에서 BUILDING_SNAP_MAX_M 보다 멀면 누른 좌표를 그대로 쓴다
 */
export async function snapToBuilding(picked: LatLng, address: string | null, locate: AddressLocator): Promise<LatLng> {
  if (!address) return picked;
  try {
    const building = await locate(address);
    return building && distanceM(building, picked) <= BUILDING_SNAP_MAX_M ? building : picked;
  } catch {
    return picked;
  }
}

/**
 * 고른 자리의 실제 위경도 (SCRUM-298). 검색·현재 위치처럼 정확한 좌표를 받았으면 그대로 쓰고,
 * 지도에서 눌렀으면 예시 지도의 핀 위치를 동 기준점에서 위경도로 바꾼다.
 * 검색 좌표를 핀에서 다시 계산하지 않는 것은 핀을 지도 가장자리 안쪽으로 당겨 어긋날 수 있어서다
 */
export function pickedCoords(base: LatLng, pin: Point, coords?: LatLng): LatLng {
  return coords ?? mapPointToLatLng(pin, base);
}

/** 고른 좌표를 Neighborhood 의 pinLat·pinLng 로 */
export function toPinCoords({ lat, lng }: LatLng): Pick<Neighborhood, "pinLat" | "pinLng"> {
  return { pinLat: lat, pinLng: lng };
}

/**
 * 지도에서 누른 곳(예시 동 기준 좌표)의 행정동을 A04 로 찾아 관심 상권 이름으로 쓴다.
 * 지도 클릭·지도에서 선택·길게 누르기·현재 위치·주소 검색이 함께 쓴다. 실제 API 모드에서만 A04 를 부른다.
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
    locate = defaultLocator(),
  }: {
    address?: string;
    label?: string;
    coords?: LatLng;
    resolve?: Resolver;
    reverse?: Reverser;
    locate?: AddressLocator;
  } = {},
): Promise<RegionLookup> {
  const { lat, lng } = pickedCoords(base, pin, coords);
  const pinAddress = address ? Promise.resolve(address) : reverse(lat, lng).catch(() => null);
  // 검색으로 고른 곳(주소를 받음)은 이미 건물 좌표다. 지도·현재 위치는 찾은 주소의 건물 좌표로 맞춘다
  const sent = address
    ? Promise.resolve({ lat, lng })
    : pinAddress.then((found) => snapToBuilding({ lat, lng }, found, locate));
  let region: RegionResolve;
  try {
    region = await resolve(lat, lng);
  } catch {
    return { kind: "failed" };
  }
  if (!region.supported) return { kind: "outside" };
  // 고른 자리의 동 코드를 기억하고 경계(A38)를 미리 받는다. 관심 상권의 dongCode 는 예시 동 그대로라
  // 지도는 이 값으로 행정동 경계를 그린다(A07 요약을 기다리지 않고, 처음 동 경계가 잠깐 뜨지 않게) (SCRUM-305)
  rememberDongCodeAt(lat, lng, region.dong_code);
  if (region.dong_code) void loadDongBoundary(region.dong_code).catch(() => undefined);
  if (!region.dong_name || !region.gu_name) return { kind: "failed" };
  const neighborhood = withRegion(base, { dongName: region.dong_name, guName: region.gu_name });
  return {
    kind: "found",
    neighborhood: {
      ...neighborhood,
      pinAddress: (await pinAddress) ?? fallbackPinAddress(neighborhood),
      // 진단(A09)에는 고른 자리의 좌표를 보낸다 (SCRUM-298). 지도로 골랐으면 건물 좌표 (SCRUM-301)
      ...toPinCoords(await sent),
      // 지도에서 다시 고르면 이전 검색 이름을 지운다
      pinLabel: label,
    },
  };
}

/** 고른 위치를 관심 상권으로 확정한 결과. 서울 밖이면 outside */
export type PickedArea = { kind: "placed"; neighborhood: Neighborhood } | { kind: "outside" };

/**
 * 고른 위치(지도·현재 위치·검색)를 관심 상권으로 확정한다. lookupRegion 결과를 쓰고,
 * A04 를 부르지 못해도 고른 위치이므로 주소와 좌표를 붙인다 (추천 상권 칩을 켜지 않는다).
 * 지도 화면과 진단 입력의 조건 변경 창이 함께 쓴다.
 */
export async function resolvePickedArea(
  base: Neighborhood,
  pin: Point,
  options: Parameters<typeof lookupRegion>[2] = {},
): Promise<PickedArea> {
  const result = await lookupRegion(base, pin, options);
  if (result.kind === "outside") return { kind: "outside" };
  if (result.kind === "found") return { kind: "placed", neighborhood: result.neighborhood };
  const { address, label, coords } = options;
  return {
    kind: "placed",
    neighborhood: {
      ...base,
      pinAddress: address ?? fallbackPinAddress(base),
      pinLabel: label,
      ...toPinCoords(pickedCoords(base, pin, coords)),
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
