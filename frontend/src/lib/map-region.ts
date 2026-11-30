import { isMockMode } from "@/lib/api/mock";
import { resolveRegion, type RegionResolve } from "@/lib/api/regions";
import { mapPointToLatLng } from "@/lib/mock/startup/geo";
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

/**
 * 지도에서 누른 곳(예시 동 기준 좌표)의 행정동을 A04 로 찾아 관심 상권 이름으로 쓴다.
 * 지도 클릭·지도에서 선택·길게 누르기·현재 위치가 함께 쓴다. 실제 API 모드에서만 A04 를 부른다.
 */
export async function lookupRegion(
  base: Neighborhood,
  pin: Point,
  resolve: Resolver = defaultResolver(),
): Promise<RegionLookup> {
  const { lat, lng } = mapPointToLatLng(pin, base);
  let region: RegionResolve;
  try {
    region = await resolve(lat, lng);
  } catch {
    return { kind: "failed" };
  }
  if (!region.supported) return { kind: "outside" };
  if (!region.dong_name || !region.gu_name) return { kind: "failed" };
  return { kind: "found", neighborhood: withRegion(base, { dongName: region.dong_name, guName: region.gu_name }) };
}

export const OUTSIDE_REGION_MESSAGE = "서울 밖은 아직 분석할 수 없어요. 서울 안에서 골라 주세요.";
