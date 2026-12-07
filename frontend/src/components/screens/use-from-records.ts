"use client";

import { useSyncExternalStore } from "react";

import { parseFromRecords } from "@/lib/routes";

const noSubscribe = () => () => {};

/**
 * 기록 목록에서 눌러 연 결과인지(`from=records`). 이때만 결과 화면 오른쪽 위에 휴지통을 둔다.
 * 정적 HTML 을 그릴 때는 주소를 몰라 false 다
 */
export function useFromRecords(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => parseFromRecords(new URLSearchParams(window.location.search)),
    () => false,
  );
}
