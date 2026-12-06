/**
 * 마이페이지(S09) 목록 표시 규칙 (SCRUM-248).
 * 마이페이지는 묶음마다 최신 몇 개만 보여 주고, 나머지는 전체 보기 페이지에서 본다.
 */

/** 마이페이지에서 묶음마다 보여 줄 최신 기록 수 */
export const MY_REPORT_PREVIEW_COUNT = 3;

/** 마이페이지와 전체 보기 페이지 주소. 마이페이지(/saved) 아래라 로그인 필요 경로 규칙을 그대로 받는다 */
export const MY_REPORT_PATHS = {
  home: "/saved",
  diagnoses: "/saved/diagnoses",
  contracts: "/saved/contracts",
} as const;

/**
 * 계약서 탭에서 여는 계약서 검토 전체. 마이페이지의 전체 목록(MY_REPORT_PATHS.contracts)과 같은 화면이지만
 * 계약서 탭 아래 주소라 하단 탭 강조·탭별 마지막 화면 기억·돌아가기가 모두 계약서 탭을 따른다
 */
export const CONTRACT_RECORDS_PATH = "/contract/records";

/** 앞에서부터 limit 개와, 그보다 더 있는지. 목록은 이미 최신순이다 */
export function previewRecords<T>(
  items: readonly T[],
  limit: number = MY_REPORT_PREVIEW_COUNT,
): { shown: T[]; hasMore: boolean } {
  return { shown: items.slice(0, limit), hasMore: items.length > limit };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 삭제까지 남은 날수. 지났으면 0 */
export function daysLeft(expiresAt: string, now: Date): number {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now.getTime()) / DAY_MS));
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 기록 시각. 보는 기기의 시간대로 `2026.11.30 14:05` */
export function formatRecordTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
