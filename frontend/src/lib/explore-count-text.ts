import { NO_DATA } from "@/lib/area-summary";

/**
 * 상권 요약 창(지도 분석하기 결과)의 값 글자. 값이 아직 없고 조회 중이면 null 을 돌려주고,
 * 화면은 null 자리에 스켈레톤을 그린다 (SCRUM-351).
 */

/** 영업 중 매장 수. 조회 중이면 null, 끝났는데 없으면 자료 없음 */
export function activeText(stats: { activeCount: number } | null, loading: boolean): string | null {
  if (stats) return `${stats.activeCount.toLocaleString("ko-KR")}건`;
  return loading ? null : NO_DATA;
}

/** 5건 미만(masked)·자료 없음(unavailable)은 API 가 준 문구를, 정확한 값은 `N건` 으로 보여 준다. 조회 중이면 null */
export function countText(
  value: { status: string; display: string } | null | undefined,
  loading: boolean,
): string | null {
  if (!value) return loading ? null : "-";
  return value.status === "exact" ? `${value.display}건` : value.display;
}

/** 정확한 개수(영업 수 등). 조회 중이면 null, 없으면 - */
export function numText(value: number | null, loading: boolean): string | null {
  if (value !== null) return `${value.toLocaleString("ko-KR")}건`;
  return loading ? null : "-";
}
