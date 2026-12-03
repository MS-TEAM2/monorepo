"use client";

import { useCallback, useEffect, useState } from "react";

import { toErrorKind, type ApiErrorKind } from "@/lib/api/errors";
import type { DongBoundary } from "@/lib/dong-boundary";
import { loadDongBoundary, peekDongBoundary } from "@/lib/dong-boundary-loader";

export type DongBoundaryState = {
  boundary: DongBoundary | null;
  /**
   * 지도에 그릴 경계. 새 동의 경계를 받는 동안에는 직전에 그리던 경계를 유지한다.
   * (없애면 지도가 반경 원으로 되돌아갔다가 새 경계로 가서 깜빡인다.) 받지 못하면 null
   */
  shownBoundary: DongBoundary | null;
  /** 경계를 받는 중. 이때 지도는 반경 원을 그대로 보여 준다 */
  loading: boolean;
  /** 받지 못했을 때의 오류. 화면은 경계 없이 집계만 보여 준다 */
  error: ApiErrorKind | null;
  retry: () => void;
};

type Answer = { code: string; boundary: DongBoundary | null; error: ApiErrorKind | null };

const NONE: Answer = { code: "", boundary: null, error: null };

/** 행정동 경계를 A38 로 받는다(SCRUM-305). `null` 은 동을 아직 모르는 상태(받는 중으로 보고 직전 경계를 유지한다). 동이 바뀌면 다시 받고, 이미 받은 동은 캐시에서 바로 준다 */
export function useDongBoundary(
  dongCode: string | null,
  {
    keepPrevious = true,
  }: {
    /** false 면 직전 경계를 잊는다. 지도를 비웠다가(지도에서 선택) 새로 고르면 이전 동 경계를 다시 그리지 않게 한다 */
    keepPrevious?: boolean;
  } = {},
): DongBoundaryState {
  const [answer, setAnswer] = useState<Answer>(NONE);
  const [attempt, setAttempt] = useState(0);
  const cached = dongCode === null ? null : peekDongBoundary(dongCode);

  useEffect(() => {
    if (dongCode === null || peekDongBoundary(dongCode)) return;
    let live = true;
    loadDongBoundary(dongCode).then(
      (boundary) => live && setAnswer({ code: dongCode, boundary, error: null }),
      (error: unknown) => live && setAnswer({ code: dongCode, boundary: null, error: toErrorKind(error) }),
    );
    return () => {
      live = false;
    };
  }, [dongCode, attempt]);

  const retry = useCallback(() => {
    setAnswer(NONE);
    setAttempt((n) => n + 1);
  }, []);

  const current = answer.code === dongCode ? answer : null;
  const boundary = cached ?? current?.boundary ?? null;
  const error = boundary ? null : (current?.error ?? null);
  // 렌더 중 파생 상태: 새 경계가 생기면 그것을 "직전 경계"로 기억한다
  const [lastShown, setLastShown] = useState<DongBoundary | null>(null);
  if (!keepPrevious && lastShown !== null) setLastShown(null);
  else if (keepPrevious && boundary && boundary !== lastShown) setLastShown(boundary);
  const loading = !boundary && !error;
  return { boundary, shownBoundary: boundary ?? (loading && keepPrevious ? lastShown : null), loading, error, retry };
}
