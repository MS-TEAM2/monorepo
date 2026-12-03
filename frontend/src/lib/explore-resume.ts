/**
 * 상권 지도에서 로그인하러 갈 때 지금 보던 분석 상태(분석 범위 기준·분석 결과를 펼쳤는지)를 이 탭의 sessionStorage 에 둔다.
 * 위치·반경·업종은 startup-selection 이 따로 남긴다. 구글·카카오 로그인은 사이트를 떠났다 돌아오므로
 * 이 값이 없으면 행정동 지표를 보려고 로그인해도 반경 기준 첫 화면으로 돌아온다 (specs/social-login R4).
 * 돌아와서 한 번 되살리면 지운다. 서버로 보내지 않는다.
 */

import type { AreaBasis } from "@/lib/entry-draft";
import type { SessionStorageLike } from "@/lib/session";

export const EXPLORE_RESUME_KEY = "jcs.explore.resume.v1";

export type ExploreResume = { areaBasis: AreaBasis; analyzed: boolean };

type StorageOption = { storage?: SessionStorageLike | null };

function defaultStorage(): SessionStorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveExploreResume(resume: ExploreResume, { storage = defaultStorage() }: StorageOption = {}): void {
  try {
    storage?.setItem(EXPLORE_RESUME_KEY, JSON.stringify(resume));
  } catch {
    // 저장하지 못하면 로그인 후 위치·반경·업종만 되살아난다
  }
}

/** 저장된 원본 문자열. useSyncExternalStore 의 스냅샷으로 쓴다 */
export function readExploreResumeRaw({ storage = defaultStorage() }: StorageOption = {}): string | null {
  try {
    return storage?.getItem(EXPLORE_RESUME_KEY) ?? null;
  } catch {
    return null;
  }
}

/** 원본 문자열을 분석 상태로 바꾼다. 없거나 깨졌으면 null */
export function parseExploreResume(raw: string | null): ExploreResume | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { areaBasis, analyzed } = value as Record<string, unknown>;
    if ((areaBasis !== "radius" && areaBasis !== "dong") || typeof analyzed !== "boolean") return null;
    return { areaBasis, analyzed };
  } catch {
    return null;
  }
}

/** 한 번 되살린 뒤 지운다 */
export function clearExploreResume({ storage = defaultStorage() }: StorageOption = {}): void {
  try {
    storage?.removeItem(EXPLORE_RESUME_KEY);
  } catch {
    // 지우지 못해도 다음 로그인 때 덮어쓴다
  }
}
