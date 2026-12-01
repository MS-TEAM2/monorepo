import { NEIGHBORHOODS } from "@/lib/mock/startup/data";
import type { Neighborhood } from "@/lib/mock/startup/types";

/**
 * 시작 선택 패널의 예시 관심 상권 검색기. 화면 시안의 예시 동네 이름만 찾는다.
 * 카카오 JavaScript 키가 있으면 패널은 이 검색기 대신 카카오 주소·상호 검색(lib/address/geocoder)을 쓴다 (SCRUM-94).
 */
export type AreaSearcher = {
  /** 예시 검색기면 true. 화면은 `예시 데이터`를 표시한다 */
  readonly isSample: boolean;
  search(query: string, signal?: AbortSignal): Promise<Neighborhood[]>;
};

const MAX_RESULTS = 8;

function normalize(text: string): string {
  return text.replace(/\s+/g, "").toLowerCase();
}

export const sampleAreaSearcher: AreaSearcher = {
  isSample: true,
  async search(query) {
    const needle = normalize(query);
    if (needle.length === 0) return [];
    return NEIGHBORHOODS.filter(
      (area) => normalize(area.name).includes(needle) || normalize(area.shortName).includes(needle),
    ).slice(0, MAX_RESULTS);
  },
};

/** 카카오 키가 없을 때 패널이 쓰는 검색기 */
export function getAreaSearcher(): AreaSearcher {
  return sampleAreaSearcher;
}
