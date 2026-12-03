import { resolveRegion } from "@/lib/api/regions";
import { loadDongBoundary } from "@/lib/dong-boundary-loader";

/**
 * 지도 한 점이 어느 행정동인지(A04) 미리 알아 두는 캐시 (SCRUM-305).
 * 행정동 탭에서 길게 누르는 동안 A04 → A38 을 미리 불러, 링이 다 차는 순간 핀과 경계가 함께 옮겨 가게 한다.
 * A07 요약은 집계까지 계산해 늦게 오므로 동을 알아내는 데는 이 값을 먼저 쓴다.
 */
const resolved = new Map<string, string | null>();
const pending = new Map<string, Promise<string | null>>();

/** 같은 지점을 가리키는 키. 소수 5자리(약 1m)로 맞춰 좌표 변환 오차를 흡수한다 */
function keyOf(lat: number, lng: number): string {
  return `${lat.toFixed(5)},${lng.toFixed(5)}`;
}

/** 이미 알아낸 동 코드. 모르면 undefined, 서울 밖이면 null */
export function peekDongCodeAt(lat: number, lng: number): string | null | undefined {
  return resolved.get(keyOf(lat, lng));
}

/** 다른 곳에서 A04 로 이미 알아낸 동 코드를 기억한다(지도에서 고르기·길게 누르기의 lookupRegion) */
export function rememberDongCodeAt(lat: number, lng: number, code: string | null): void {
  resolved.set(keyOf(lat, lng), code);
}

/** 그 지점의 동 코드를 알아낸다(A04). 실패는 캐시하지 않는다 */
export function dongCodeAt(lat: number, lng: number): Promise<string | null> {
  const key = keyOf(lat, lng);
  if (resolved.has(key)) return Promise.resolve(resolved.get(key) ?? null);
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  const request = resolveRegion(lat, lng)
    .then((region) => {
      const code = region.supported ? region.dong_code : null;
      resolved.set(key, code);
      return code;
    })
    .finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

/** 그 지점의 동과 경계를 미리 받아 둔다. 실패해도 조용히 넘어간다(고른 뒤 평소대로 다시 받는다) */
export async function prefetchDongBoundaryAt(lat: number, lng: number): Promise<void> {
  try {
    const code = await dongCodeAt(lat, lng);
    if (code) await loadDongBoundary(code);
  } catch {
    // 미리 받기 실패는 무시한다
  }
}

/** 테스트에서 캐시를 비운다 */
export function resetDongAtPointCache(): void {
  resolved.clear();
  pending.clear();
}
