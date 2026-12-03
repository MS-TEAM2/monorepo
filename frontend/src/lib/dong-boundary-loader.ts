import { getRegionBoundary } from "@/lib/api/regions";
import { toDongBoundary, type DongBoundary } from "@/lib/dong-boundary";

/**
 * 행정동 경계 A38 호출 + 동 코드별 캐시 (SCRUM-305).
 * 받은 경계는 페이지를 닫기 전까지 들고 있어 같은 동을 다시 열어도 다시 받지 않는다.
 * 진행 중인 요청은 같은 동끼리 하나를 나눠 쓴다. 실패는 캐시하지 않아 다시 열면 다시 시도한다.
 */
const loaded = new Map<string, DongBoundary>();
const pending = new Map<string, Promise<DongBoundary>>();

/** 이미 받은 경계. 없으면 null */
export function peekDongBoundary(dongCode: string): DongBoundary | null {
  return loaded.get(dongCode) ?? null;
}

export function loadDongBoundary(dongCode: string): Promise<DongBoundary> {
  const cached = loaded.get(dongCode);
  if (cached) return Promise.resolve(cached);
  const inFlight = pending.get(dongCode);
  if (inFlight) return inFlight;
  const request = getRegionBoundary(dongCode)
    .then((response) => {
      const boundary = toDongBoundary(response);
      loaded.set(dongCode, boundary);
      return boundary;
    })
    .finally(() => pending.delete(dongCode));
  pending.set(dongCode, request);
  return request;
}

/** 테스트에서 캐시를 비운다 */
export function resetDongBoundaryCache(): void {
  loaded.clear();
  pending.clear();
}
