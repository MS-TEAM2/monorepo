"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { MIN_QUERY_LENGTH, type GeocodeResult, type Geocoder } from "./geocoder";

/** 입력이 이만큼 멈추면 조회한다 (기획서 S02 제안값, 사용량을 보고 조정) */
export const AUTOCOMPLETE_DELAY_MS = 300;

export type AutocompleteState =
  | { kind: "idle" }
  | { kind: "searching" }
  | { kind: "results"; query: string; items: GeocodeResult[] }
  | { kind: "error" };

/** 위아래 화살표로 후보를 옮긴다. 끝에서는 반대쪽 끝으로 돈다. 후보가 없으면 -1 */
export function moveActive(index: number, delta: 1 | -1, length: number): number {
  if (length === 0) return -1;
  if (index < 0) return delta === 1 ? 0 : length - 1;
  return (index + delta + length) % length;
}

/** 후보 수를 화면 낭독기에 알릴 문장 */
export function candidatesAnnouncement(items: readonly GeocodeResult[]): string {
  if (items.length === 0) return "검색 결과가 없어요.";
  const addresses = items.filter((i) => i.kind === "address").length;
  const places = items.length - addresses;
  const parts = [addresses > 0 && `주소 ${addresses}개`, places > 0 && `상호 ${places}개`].filter(Boolean);
  return `후보 ${items.length}개 (${parts.join(", ")}). 위아래 화살표로 고르고 엔터를 누르세요.`;
}

/**
 * 주소·상호 자동완성 (기획서 S02). 2글자 이상 입력하고 입력이 멈추면 조회하고,
 * 앞선 요청은 취소해 마지막 입력의 결과만 보여 준다. 조회하는 동안에는 이전 후보를 두지 않는다.
 * searchNow 는 엔터·검색 버튼용으로, 지금 입력의 결과가 있으면 그대로, 없으면 바로 조회해 돌려준다.
 * paused 면 자동 조회하지 않고 후보를 숨긴다(고른 뒤·Esc 로 닫은 뒤). searchNow 는 그래도 동작한다.
 */
export function useAddressAutocomplete(geocoder: Geocoder, query: string, paused = false) {
  const trimmed = query.trim();
  const [state, setState] = useState<AutocompleteState>({ kind: "idle" });
  const controllerRef = useRef<AbortController | null>(null);
  /** 마지막으로 조회한 입력. 같은 입력을 두 번 조회하지 않는다 */
  const lastQueryRef = useRef<string | null>(null);

  const run = useCallback(
    (text: string): Promise<GeocodeResult[] | null> => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      lastQueryRef.current = text;
      setState({ kind: "searching" });
      return geocoder.search(text, controller.signal).then(
        (items) => {
          if (controller.signal.aborted) return null;
          setState({ kind: "results", query: text, items });
          return items;
        },
        () => {
          if (!controller.signal.aborted) setState({ kind: "error" });
          return null;
        },
      );
    },
    [geocoder],
  );

  useEffect(() => {
    if (paused) return;
    if (trimmed.length < MIN_QUERY_LENGTH) {
      controllerRef.current?.abort();
      lastQueryRef.current = null;
      return;
    }
    const timer = window.setTimeout(() => {
      if (lastQueryRef.current !== trimmed) void run(trimmed);
    }, AUTOCOMPLETE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [trimmed, run, paused]);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const visible: AutocompleteState = paused || trimmed.length < MIN_QUERY_LENGTH ? { kind: "idle" } : state;

  function searchNow(): Promise<GeocodeResult[] | null> {
    if (trimmed.length < MIN_QUERY_LENGTH) return Promise.resolve(null);
    if (state.kind === "results" && state.query === trimmed) return Promise.resolve(state.items);
    return run(trimmed);
  }

  return { state: visible, searchNow, retry: () => void run(trimmed) };
}
