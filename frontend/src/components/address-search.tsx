"use client";

import { MapPinOff, Search } from "lucide-react";
import { useId, useState, type FormEvent, type KeyboardEvent } from "react";

import { AddressCandidates, candidateId } from "@/components/address-candidates";
import { ErrorNotice } from "@/components/feedback/error-notice";
import { SampleDataBadge } from "@/components/feedback/sample-data";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MascotSpinner } from "@/components/mascot";
import { getGeocoder, MIN_QUERY_LENGTH, type GeocodeResult } from "@/lib/address/geocoder";
import { selectAddress, type SelectedAddress } from "@/lib/address/select";
import { candidatesAnnouncement, moveActive, useAddressAutocomplete } from "@/lib/address/use-autocomplete";
import { toErrorKind, type ApiErrorKind } from "@/lib/api/errors";
import { resolveRegion } from "@/lib/api/regions";

type AddressSearchProps = {
  /** 서울 안의 주소를 고르면 위도·경도·주소·행정동을 넘긴다 */
  onSelect: (value: SelectedAddress) => void;
  /** 처음 입력칸에 넣을 값. 이 값으로는 자동 조회하지 않는다 */
  defaultQuery?: string;
  label?: string;
};

/** 후보를 고른 뒤 A04 로 확인하는 상태 */
type Choice =
  | { kind: "none" }
  | { kind: "resolving" }
  | { kind: "out_of_service" }
  | { kind: "error"; error: ApiErrorKind; retry: () => void };

export const SEARCH_EMPTY_MESSAGE =
  "찾는 주소나 상호가 없어요. 도로명(예: 양화로 160), 지번(예: 서교동 358), 상호로 다시 검색해 보세요.";
export const SEARCH_FAILED_MESSAGE = "지금은 주소 검색을 쓸 수 없어요. 잠시 뒤 다시 시도해 주세요.";

/**
 * 주소·상호 검색 (스펙 R6, 기획서 S02 `주소·상호 검색`). S04 진단 입력이 쓴다.
 * 검색은 geocoder(카카오, 키가 없으면 예시 주소 목록), 행정동·서울 여부는 A04 로 확인한다.
 * 입력이 멈추면 후보를 보여 주고, 위아래 화살표와 엔터로 고른다. 엔터·검색 버튼은 첫 번째 후보를 고른다.
 */
export function AddressSearch({ onSelect, defaultQuery = "", label = "주소 검색" }: AddressSearchProps) {
  const geocoder = getGeocoder();
  const inputId = useId();
  const listId = useId();
  const [query, setQuery] = useState(defaultQuery);
  // 고르거나 Esc 로 닫은 입력이면 후보를 다시 열지 않는다. 처음 넣은 주소도 이미 고른 값이다
  const [closedQuery, setClosedQuery] = useState<string | null>(defaultQuery.trim() || null);
  const [choice, setChoice] = useState<Choice>({ kind: "none" });
  const [active, setActive] = useState({ query: "", index: -1 });
  const trimmed = query.trim();
  const { state, searchNow, retry } = useAddressAutocomplete(geocoder, query, closedQuery === trimmed);

  const items = state.kind === "results" ? state.items : [];
  const activeIndex = state.kind === "results" && active.query === state.query ? active.index : -1;
  const open = state.kind === "results" && items.length > 0;

  async function choose(result: GeocodeResult) {
    setClosedQuery(trimmed);
    setChoice({ kind: "resolving" });
    try {
      const selection = await selectAddress(result, resolveRegion);
      if (selection.status === "out_of_service") {
        setChoice({ kind: "out_of_service" });
        return;
      }
      setChoice({ kind: "none" });
      onSelect(selection.value);
    } catch (error) {
      setChoice({ kind: "error", error: toErrorKind(error), retry: () => void choose(result) });
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const picked = activeIndex >= 0 ? items[activeIndex] : undefined;
    if (picked) {
      void choose(picked);
      return;
    }
    if (trimmed.length < MIN_QUERY_LENGTH) return;
    // 고른 뒤 다시 누르면 같은 입력으로 다시 찾는다
    if (closedQuery === trimmed) setClosedQuery(null);
    const found = await searchNow();
    const first = found?.[0];
    if (first) void choose(first);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!open || state.kind !== "results") return;
      event.preventDefault();
      setActive({
        query: state.query,
        index: moveActive(activeIndex, event.key === "ArrowDown" ? 1 : -1, items.length),
      });
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      setClosedQuery(trimmed);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-2" role="search">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={inputId} className="text-sm font-bold text-foreground">
            {label}
          </label>
          {geocoder.isSample && <SampleDataBadge />}
        </div>
        <div className="flex gap-2">
          <Input
            id={inputId}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeIndex >= 0 ? candidateId(listId, activeIndex) : undefined}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setClosedQuery(null);
              setChoice({ kind: "none" });
            }}
            onKeyDown={onKeyDown}
            placeholder="도로명, 지번, 상호 (예: 홍대입구)"
            autoComplete="off"
            enterKeyHint="search"
            className="min-h-11 text-base"
          />
          <Button
            type="submit"
            className="min-h-11 shrink-0"
            disabled={trimmed.length < MIN_QUERY_LENGTH || state.kind === "searching" || choice.kind === "resolving"}
          >
            <Search aria-hidden="true" />
            검색
          </Button>
        </div>
      </form>

      <div className="flex flex-col gap-2">
        <p aria-live="polite" className="sr-only">
          {state.kind === "results" ? candidatesAnnouncement(items) : ""}
        </p>
        {state.kind === "searching" && (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <MascotSpinner motion="tilt" />
            주소를 찾는 중이에요…
          </p>
        )}
        {choice.kind === "resolving" && (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <MascotSpinner motion="tilt" />
            고른 위치를 확인하는 중이에요…
          </p>
        )}

        {state.kind === "results" && items.length === 0 && (
          <p className="text-sm text-muted-foreground">{SEARCH_EMPTY_MESSAGE}</p>
        )}

        {state.kind === "error" && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
            <span>{SEARCH_FAILED_MESSAGE}</span>
            <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={retry}>
              다시 시도
            </Button>
          </div>
        )}

        {choice.kind === "out_of_service" && (
          <div role="alert" className="flex gap-2 rounded-xl border bg-card p-3 text-sm">
            <MapPinOff className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
            <p>
              <strong className="font-bold">지금은 서울만 지원해요.</strong> 서울 안의 주소를 골라 주세요.
            </p>
          </div>
        )}

        {choice.kind === "error" && <ErrorNotice kind={choice.error} onRetry={choice.retry} />}

        {open && (
          <AddressCandidates
            id={listId}
            items={items}
            activeIndex={activeIndex}
            onChoose={(item) => void choose(item)}
            disabled={choice.kind === "resolving"}
          />
        )}
      </div>
    </div>
  );
}
