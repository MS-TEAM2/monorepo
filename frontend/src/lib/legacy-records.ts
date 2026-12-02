import type { SessionStorageLike } from "@/lib/session";

/**
 * 예전에 이 브라우저에 쌓던 분석기록(lib/my-report)의 저장 키 (SCRUM-284).
 * 기록은 이제 서버 목록(A10·A32)만 쓴다. 남아 있는 값은 쓰지 않으므로 앱을 열 때 한 번 지운다.
 */
export const LEGACY_RECORDS_KEY = "jcs.myReport.v1";

/** 남은 예전 분석기록을 지운다. 저장소를 못 쓰면 그냥 둔다(읽는 곳이 없다) */
export function clearLegacyRecords(storage: SessionStorageLike | null = defaultStorage()): void {
  try {
    storage?.removeItem(LEGACY_RECORDS_KEY);
  } catch {
    // 지우지 못해도 읽는 곳이 없어 화면에는 영향이 없다
  }
}

function defaultStorage(): SessionStorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
