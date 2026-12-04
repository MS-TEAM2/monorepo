"use client";

/**
 * 글로벌 네비게이션으로 탭을 옮길 때만 화면 안의 작업 상태를 이 기기 메모리에 남긴다 (SCRUM-379).
 * `useTabState` 는 `useState` 처럼 쓰되, 글로벌 네비게이션을 누른 직후에 화면이 사라지면 값을 보관하고
 * 그 탭으로 글로벌 네비게이션을 통해 돌아올 때 복원한다. 링크 이동·뒤로 가기·로그아웃처럼 그 밖의 경로로
 * 사라지거나 돌아오면 보관하지 않고 버린다. 저장소(sessionStorage 등)에는 쓰지 않아 업로드할 파일 같은 값이 남지 않는다.
 */
import { type Dispatch, type SetStateAction, useEffect, useLayoutEffect, useRef, useState } from "react";

const saved = new Map<string, unknown>();
const scrolls = new Map<string, number>();
/** 글로벌 네비게이션을 누른 뒤 이동이 끝날 때까지 true */
let navigating = false;
let giveUp: ReturnType<typeof setTimeout> | undefined;

/** 이동이 끝났다는 신호가 오지 않아도(이동이 취소된 경우 등) 이 시간 뒤에는 보존을 멈춘다 */
const NAVIGATION_TIMEOUT_MS = 10_000;

/** 글로벌 네비게이션을 눌렀다. 지금 화면의 스크롤 위치를 탭별로 기억해 둔다 */
export function beginGlobalNavigation(scrollKey: string | null, scrollY: number): void {
  navigating = true;
  if (scrollKey !== null) scrolls.set(scrollKey, scrollY);
  clearTimeout(giveUp);
  giveUp = setTimeout(endGlobalNavigation, NAVIGATION_TIMEOUT_MS);
}

/** 이동이 끝났다(새 화면이 그려진 뒤). 이후의 이동은 보존하지 않는다 */
export function endGlobalNavigation(): void {
  navigating = false;
  clearTimeout(giveUp);
}

export function isGlobalNavigation(): boolean {
  return navigating;
}

/** 글로벌 네비게이션으로 돌아온 탭의 기억한 스크롤 위치. 한 번 꺼내면 지운다 */
export function takeSavedScroll(scrollKey: string): number | null {
  if (!navigating) return null;
  const y = scrolls.get(scrollKey);
  scrolls.delete(scrollKey);
  return y ?? null;
}

/** 보관한 작업 상태와 스크롤을 모두 지운다. 로그아웃·계정 변경 때 쓴다 */
export function forgetAllTabState(): void {
  saved.clear();
  scrolls.clear();
  endGlobalNavigation();
}

/** 훅을 쓸 수 없는 곳(지도 같은 외부 객체)에서 값을 보관한다. 글로벌 네비게이션으로 사라질 때만 남는다 */
export function stashTabValue(key: string, value: unknown): void {
  if (navigating) saved.set(key, value);
  else saved.delete(key);
}

/** `stashTabValue` 로 보관한 값. 글로벌 네비게이션으로 돌아왔을 때만 돌려준다 */
export function recallTabValue<T>(key: string): T | undefined {
  return navigating ? (saved.get(key) as T | undefined) : undefined;
}

/** 화면이 만들어질 때의 값. 글로벌 네비게이션으로 돌아왔고 보관한 값이 있으면 그 값, 아니면 초기값 */
export function initialTabValue<T>(key: string, initial: T | (() => T)): T {
  if (navigating && saved.has(key)) return saved.get(key) as T;
  return typeof initial === "function" ? (initial as () => T)() : initial;
}

/**
 * 글로벌 네비게이션으로 탭을 옮겨도 남는 `useState`. key 는 화면 안에서 겹치지 않게 `화면.이름` 으로 짓는다.
 * 초기값은 처음 만들 때(또는 보관한 값이 없을 때)만 쓴다.
 */
export function useTabState<T>(key: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => initialTabValue(key, initial));
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  }, [value]);

  useEffect(() => {
    return () => stashTabValue(key, latest.current);
  }, [key]);

  return [value, setValue];
}
