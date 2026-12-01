"use client";

import { ChevronDown, ChevronUp, Crosshair, LocateFixed, MapPin, Search } from "lucide-react";
import {
  useEffect,
  useId,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { AddressCandidates, candidateId } from "@/components/address-candidates";
import { SampleDataBadge } from "@/components/feedback/sample-data";
import { Mascot } from "@/components/mascot";
import { Input } from "@/components/ui/input";
import {
  getGeocoder,
  isSeoulAddress,
  MIN_QUERY_LENGTH,
  type GeocodeResult,
  type Geocoder,
} from "@/lib/address/geocoder";
import { candidatesAnnouncement, moveActive, useAddressAutocomplete } from "@/lib/address/use-autocomplete";
import { getAreaSearcher } from "@/lib/area-search";
import { isCompleteDraft, type EntryDraft } from "@/lib/entry-draft";
import { CATEGORIES, INITIAL_PIN, NEIGHBORHOODS, RADIUS_OPTIONS } from "@/lib/mock/startup/data";
import type { Category, Neighborhood, Point, RadiusM } from "@/lib/mock/startup/types";
import { locateCurrent, locateMessage } from "@/lib/current-location";
import { areaLabel, candidateLabel, OUTSIDE_REGION_MESSAGE } from "@/lib/map-region";
import { locateInSample } from "@/lib/sample-location";
import { cn } from "@/lib/utils";

export type StepId = "neighborhood" | "category" | "radius";

type EntryModalProps = {
  /** 지금 조건. 관심 상권까지 고르면 바꾸는 즉시 지도에 반영된다 (SCRUM-219) */
  draft: EntryDraft;
  /** 값을 바꾼 항목(step)도 함께 알린다 */
  onChange: (patch: Partial<EntryDraft>, step: StepId) => void;
  /** 상권 요약 결과까지 보여 준다 */
  onAnalyze: () => void;
  /** 지도에 조건이 반영돼 있는지. 아직이면 관심 상권을 고르면 바로 보여 준다는 안내를 단다 */
  applied: boolean;
  /** 지도에서 관심 상권 위치를 고르는 중인지 */
  picking: boolean;
  onPickingChange: (picking: boolean) => void;
  /** `현재 위치`·주소 검색으로 찾은 동·핀. 화면이 A04 로 행정동 이름을 확인한 뒤 반영한다 (SCRUM-219, SCRUM-94) */
  onLocate: (location: LocatedArea) => void;
  /** 바뀌면 패널을 접는다. 처음 세 항목을 다 골랐을 때·분석하기·분석 창을 펼칠 때 쓴다 */
  collapseKey: number;
  /** 사용자가 접힌 패널을 펼쳤다. 화면은 분석 창을 접어 서로 겹치지 않게 한다 (SCRUM-219) */
  onExpand?: () => void;
};

const STEPS: { id: StepId; label: string }[] = [
  { id: "neighborhood", label: "관심 상권" },
  { id: "category", label: "업종 선택" },
  { id: "radius", label: "분석 반경" },
];

/** SCRUM-191 시안의 선택 칩 (지원정책 분야 칩과 같은 모양) */
const CHIP = "min-h-11 rounded-full border px-4 text-sm font-bold transition-colors";
const CHIP_ON = "border-primary bg-primary text-primary-foreground";
const CHIP_OFF = "border-input bg-card text-ink-600 hover:border-brand-light";
/** 추천 상권 칩. 한 줄에 3개씩 두고 구·동을 두 줄로 보여 패널 너비를 채운다 */
const AREA_CHIP = "min-h-11 min-w-0 rounded-2xl border px-2 py-1.5 text-center transition-colors";

/** SCRUM-191 시안의 단계 전환 움직임 (진단 입력과 같은 모양) */
const STEP_MOTION =
  "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4 motion-safe:duration-300";

function categoriesLabel(categories: readonly Category[]): string {
  if (categories.length === 0) return "전체 9종";
  const [first] = categories;
  return categories.length === 1 ? (first?.label ?? "") : `${first?.label ?? ""} 외 ${categories.length - 1}`;
}

/** 업종 칩을 누르면 넣거나 뺀다. 9종을 모두 고르면 전체와 같으므로 비운다 */
function toggleCategory(categories: readonly Category[], target: Category): Category[] {
  const next = categories.some((c) => c.id === target.id)
    ? categories.filter((c) => c.id !== target.id)
    : [...categories, target];
  return next.length === CATEGORIES.length ? [] : next;
}

function radiusLabel(radiusM: RadiusM) {
  return radiusM >= 1000 ? "1km" : `${radiusM}m`;
}

const SEARCH_DELAY_MS = 250;

type SearchState =
  { kind: "idle" } | { kind: "searching" } | { kind: "results"; items: Neighborhood[] } | { kind: "error" };

/** 고른 위치. 화면이 A04 로 행정동 이름을 확인한 뒤 반영한다. address 는 검색으로 고른 주소 */
export type LocatedArea = { neighborhood: Neighborhood; pin: Point; address?: string; label?: string };

export const SAMPLE_MAP_OUTSIDE_MESSAGE =
  "이 위치는 아직 예시 지도에 없어요. 예시 상권 6곳 근처의 주소나 상호를 골라 주세요.";
export const AREA_SEARCH_FAILED_MESSAGE =
  "지금은 주소 검색을 쓸 수 없어요. 지도를 길게 누르거나 현재 위치로 골라 주세요.";

/**
 * 검색 후보를 예시 지도의 동·핀으로 바꾼다. 서울 밖 주소면 outside, 예시 동에서 멀면 sample_outside.
 * 서울 여부는 화면이 A04 로 다시 확인한다 (카카오의 행정구역 코드는 쓰지 않는다).
 */
export function locateCandidate(
  item: Pick<GeocodeResult, "kind" | "name" | "address" | "lat" | "lng">,
): { kind: "found"; location: LocatedArea } | { kind: "outside" } | { kind: "sample_outside" } {
  if (!isSeoulAddress(item.address)) return { kind: "outside" };
  const found = locateInSample({ lat: item.lat, lng: item.lng });
  if (!found) return { kind: "sample_outside" };
  return { kind: "found", location: { ...found, address: item.address, label: candidateLabel(item) } };
}

/**
 * 추천 상권 칩을 직접 눌러 고른 것인지. 검색·현재 위치·지도로 고른 곳도 가까운 예시 동 데이터를 쓰지만
 * 고른 위치의 주소(pinAddress)가 붙으므로 칩은 켜지 않는다.
 */
export function isRecommendedPick(selected: Neighborhood | null, area: Neighborhood): boolean {
  return selected !== null && selected.dongCode === area.dongCode && selected.pinAddress === undefined;
}

type SearchSlots = {
  /** 입력칸과 결과 사이에 둘 내용 (현재 위치·지도에서 선택 버튼) */
  between: ReactNode;
  /** 입력 전에 보여 줄 내용 (추천 상권) */
  idle: ReactNode;
};

/** 예시 모드: 예시 동 이름으로 찾는다 (카카오 키가 없을 때) */
function SampleAreaSearch({
  selected,
  onSelect,
  between,
  idle,
}: SearchSlots & { selected: Neighborhood | null; onSelect: (area: Neighborhood) => void }) {
  const searcher = getAreaSearcher();
  const inputId = useId();
  const [query, setQuery] = useState("");
  const [state, setState] = useState<SearchState>({ kind: "idle" });
  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length === 0) return;
    const controller = new AbortController();
    // 글자를 칠 때마다 부르지 않도록 잠깐 기다린다
    const timer = window.setTimeout(() => {
      setState({ kind: "searching" });
      searcher
        .search(trimmed, controller.signal)
        .then((items) => {
          if (!controller.signal.aborted) setState({ kind: "results", items });
        })
        .catch(() => {
          if (!controller.signal.aborted) setState({ kind: "error" });
        });
    }, SEARCH_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, searcher]);

  return (
    <div className="space-y-2.5">
      <form role="search" onSubmit={(e) => e.preventDefault()}>
        <label htmlFor={inputId} className="sr-only">
          관심 상권 검색
        </label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-400"
            aria-hidden="true"
          />
          <Input
            id={inputId}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (e.target.value.trim().length === 0) setState({ kind: "idle" });
            }}
            placeholder="동 이름으로 검색 (예: 공덕동)"
            autoComplete="off"
            enterKeyHint="search"
            className="min-h-11 rounded-xl pl-9 text-base"
          />
        </div>
      </form>
      {between}

      <div aria-live="polite">
        {trimmed.length === 0 || state.kind === "idle" ? (
          idle
        ) : state.kind === "searching" ? (
          <p className="text-sm text-ink-500">상권을 찾는 중이에요…</p>
        ) : state.kind === "error" ? (
          <p role="alert" className="text-sm text-destructive">
            검색하지 못했어요. 잠시 뒤 다시 입력해 주세요.
          </p>
        ) : state.items.length === 0 ? (
          <p className="text-sm text-ink-500">찾는 상권이 없어요. 지금은 예시 상권 6곳만 검색돼요.</p>
        ) : (
          <ul
            aria-label="상권 검색 결과"
            className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card"
          >
            {state.items.map((area) => (
              <li key={area.dongCode}>
                <button
                  type="button"
                  onClick={() => onSelect(area)}
                  aria-current={isRecommendedPick(selected, area) || undefined}
                  className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-sm font-bold text-foreground transition-colors hover:bg-primary-soft"
                >
                  <MapPin className="size-4 shrink-0 text-brand" aria-hidden="true" />
                  {area.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * 카카오 주소·상호 검색 (SCRUM-94, 기획서 S02). 입력이 멈추면 후보를 보여 주고 위아래 화살표·엔터로 고른다.
 * 고른 후보는 예시 지도의 동·핀으로 바꿔 onLocate 로 넘긴다. 예시 동에서 멀면 안내만 한다.
 */
function KakaoAreaSearch({
  geocoder,
  onLocate,
  between,
  idle,
}: SearchSlots & { geocoder: Geocoder; onLocate: (location: LocatedArea) => void }) {
  const inputId = useId();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [closedQuery, setClosedQuery] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [active, setActive] = useState({ query: "", index: -1 });
  const trimmed = query.trim();
  const { state, searchNow, retry } = useAddressAutocomplete(geocoder, query, closedQuery === trimmed);

  const items = state.kind === "results" ? state.items : [];
  const activeIndex = state.kind === "results" && active.query === state.query ? active.index : -1;
  const open = state.kind === "results" && items.length > 0;

  function choose(item: GeocodeResult) {
    setClosedQuery(trimmed);
    const result = locateCandidate(item);
    if (result.kind === "found") {
      setNotice(null);
      onLocate(result.location);
    } else {
      setNotice(result.kind === "outside" ? OUTSIDE_REGION_MESSAGE : SAMPLE_MAP_OUTSIDE_MESSAGE);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const picked = activeIndex >= 0 ? items[activeIndex] : undefined;
    if (picked) {
      choose(picked);
      return;
    }
    if (closedQuery === trimmed) setClosedQuery(null);
    const first = (await searchNow())?.[0];
    if (first) choose(first);
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && open && state.kind === "results") {
      event.preventDefault();
      setActive({
        query: state.query,
        index: moveActive(activeIndex, event.key === "ArrowDown" ? 1 : -1, items.length),
      });
    } else if (event.key === "Escape" && open) {
      // 패널의 Esc(접기)보다 먼저 후보만 닫는다
      event.preventDefault();
      event.nativeEvent.stopImmediatePropagation();
      setClosedQuery(trimmed);
    }
  }

  return (
    <div className="space-y-2.5">
      <form role="search" onSubmit={(e) => void submit(e)}>
        <label htmlFor={inputId} className="sr-only">
          관심 상권 주소·상호 검색
        </label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-400"
            aria-hidden="true"
          />
          <Input
            id={inputId}
            type="search"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeIndex >= 0 ? candidateId(listId, activeIndex) : undefined}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setClosedQuery(null);
              setNotice(null);
            }}
            onKeyDown={onKeyDown}
            placeholder="주소나 상호로 검색 (예: 공덕역)"
            autoComplete="off"
            enterKeyHint="search"
            className="min-h-11 rounded-xl pl-9 text-base"
          />
        </div>
      </form>
      {between}

      <p aria-live="polite" className="sr-only">
        {state.kind === "results" ? candidatesAnnouncement(items) : ""}
      </p>
      {notice && (
        <p role="alert" className="text-sm text-destructive">
          {notice}
        </p>
      )}
      {trimmed.length < MIN_QUERY_LENGTH || closedQuery === trimmed ? (
        idle
      ) : state.kind === "searching" ? (
        <p className="text-sm text-ink-500">주소를 찾는 중이에요…</p>
      ) : state.kind === "error" ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          <span>{AREA_SEARCH_FAILED_MESSAGE}</span>
          <button
            type="button"
            onClick={retry}
            className="min-h-11 rounded-xl px-3 font-bold text-primary transition-colors hover:bg-primary-soft"
          >
            다시 시도
          </button>
        </div>
      ) : state.kind === "results" && items.length === 0 ? (
        <p className="text-sm text-ink-500">
          찾는 주소나 상호가 없어요. 도로명(예: 마포대로 92)이나 상호로 다시 찾거나, 지도를 길게 눌러 골라 주세요.
        </p>
      ) : open ? (
        <AddressCandidates id={listId} items={items} activeIndex={activeIndex} onChoose={choose} />
      ) : null}
    </div>
  );
}

/**
 * 관심 상권 단계. 주소·상호를 검색하거나(카카오, 키가 없으면 예시 동 이름) 현재 위치·지도에서 고른다.
 * 입력 전에는 예시 상권을 바로 고를 수 있게 보여 준다.
 */
function AreaSearchStep({
  selected,
  onSelect,
  onLocate,
  picking,
  onPickingChange,
}: {
  selected: Neighborhood | null;
  onSelect: (area: Neighborhood) => void;
  /** 현재 위치·검색으로 고른 곳을 예시 지도의 동·핀으로 바꿔 넘긴다 */
  onLocate: (location: LocatedArea) => void;
  picking: boolean;
  onPickingChange: (picking: boolean) => void;
}) {
  const geocoder = getGeocoder();
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);

  function locate() {
    setLocating(true);
    setLocateError(null);
    void locateCurrent().then((result) => {
      setLocating(false);
      if (result.kind === "found") onLocate(result);
      else setLocateError(locateMessage(result.kind));
    });
  }

  const chip = (area: Neighborhood) => {
    const s = isRecommendedPick(selected, area);
    return (
      <button
        type="button"
        aria-pressed={s}
        aria-label={area.name}
        onClick={() => onSelect(area)}
        className={cn(AREA_CHIP, s ? CHIP_ON : CHIP_OFF)}
        key={area.dongCode}
      >
        <span className={cn("block text-xs", s ? "text-primary-foreground/80" : "text-ink-400")}>
          {area.gu.replace(/구$/, "")}
        </span>
        <span className="block truncate text-sm font-bold">{area.shortName}</span>
      </button>
    );
  };

  // 지도에서 고르는 동안에는 지도가 잘 보이도록 안내 한 줄만 남긴다
  if (picking) {
    return (
      <div
        role="status"
        className="flex items-center justify-between gap-2 rounded-2xl border border-brand-200 bg-primary-soft py-1 pl-4 pr-1"
      >
        <span className="flex items-center gap-2 text-sm font-bold text-primary">
          <Crosshair className="size-4 shrink-0" aria-hidden="true" />
          지도에서 원하는 위치를 눌러 주세요
        </span>
        <button
          type="button"
          onClick={() => onPickingChange(false)}
          className="min-h-11 shrink-0 rounded-xl px-3 text-sm font-bold text-ink-600 transition-colors hover:bg-card"
        >
          취소
        </button>
      </div>
    );
  }

  const between = (
    <>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={locate}
          disabled={locating}
          className="flex min-h-11 items-center justify-center gap-1.5 rounded-2xl border border-brand-200 bg-primary-soft px-3 text-sm font-bold text-primary transition-colors hover:bg-brand-100 disabled:cursor-wait disabled:opacity-60"
        >
          <LocateFixed className="size-4" aria-hidden="true" />
          {locating ? "찾는 중…" : "현재 위치"}
        </button>
        <button
          type="button"
          onClick={() => onPickingChange(true)}
          className="flex min-h-11 items-center justify-center gap-1.5 rounded-2xl border border-brand-200 bg-primary-soft px-3 text-sm font-bold text-primary transition-colors hover:bg-brand-100"
        >
          <Crosshair className="size-4" aria-hidden="true" />
          지도에서 선택
        </button>
      </div>
      {locateError && (
        <p role="alert" className="text-sm text-destructive">
          {locateError}
        </p>
      )}
      <p className="text-xs text-ink-400">지도를 길게 눌러도 그 자리를 관심 상권으로 골라요.</p>
    </>
  );

  const idle = (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-ink-500">추천 상권</span>
        <SampleDataBadge />
      </div>
      <div className="grid grid-cols-3 gap-2">{NEIGHBORHOODS.map(chip)}</div>
    </div>
  );

  return geocoder.isSample ? (
    <SampleAreaSearch selected={selected} onSelect={onSelect} between={between} idle={idle} />
  ) : (
    <KakaoAreaSearch geocoder={geocoder} onLocate={onLocate} between={between} idle={idle} />
  );
}

/**
 * 상권 지도의 시작 선택 패널 (S01 역할). 지도를 가리지 않고 왼쪽 위에 늘 떠서 상권·업종·반경을 고르게 한다.
 * 고르는 동안에는 지도를 옮기지 않고 다음 항목으로 넘어가지도 않는다. 고른 값은 옵션에 그대로 표시한다.
 * 관심 상권까지 고르면 바꾸는 즉시 지도에 반영한다(`적용` 단계 없음, SCRUM-219). 처음 세 항목을 다 고르거나 `분석하기`를 누르면 접는다.
 * 접으면 제목 자리에 고른 조건을 보여 준다. 지도 위에 조건을 바꿀 다른 입구가 없어 닫지 않는다.
 */
export function EntryModal({
  draft,
  onChange,
  onAnalyze,
  applied,
  picking,
  onPickingChange,
  onLocate,
  collapseKey,
  onExpand,
}: EntryModalProps) {
  const [step, setStep] = useState<StepId | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const complete = isCompleteDraft(draft);

  // 처음 세 항목을 다 골랐을 때·분석하기·분석 창을 펼칠 때 화면이 접는다
  const [seenCollapseKey, setSeenCollapseKey] = useState(collapseKey);
  if (seenCollapseKey !== collapseKey) {
    setSeenCollapseKey(collapseKey);
    setStep(null);
    setCollapsed(true);
  }

  // 조건을 다 고른 뒤에만 Esc 로 접는다. 지도에서 고르는 중이면 고르기를 취소한다
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (picking) onPickingChange(false);
      else if (complete) setCollapsed(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [complete, picking, onPickingChange]);

  const values: Record<StepId, string | null> = {
    neighborhood: draft.neighborhood ? areaLabel(draft.neighborhood) : null,
    category: categoriesLabel(draft.categories),
    radius: radiusLabel(draft.radiusM),
  };

  // 고른 뒤에도 그 항목의 옵션을 열어 두어 무엇을 골랐는지 보이게 한다
  function pick(patch: Partial<EntryDraft>, current: StepId) {
    onChange(patch, current);
  }

  function analyze() {
    onPickingChange(false);
    onAnalyze();
  }

  return (
    <section
      aria-label="상권 · 업종 · 반경 선택"
      className="absolute top-3 right-3 left-3 z-30 flex max-h-[calc(100%-24px)] flex-col overflow-hidden rounded-[22px] border border-line-warm bg-white/95 shadow-lifted backdrop-blur-md md:right-auto md:w-[340px]"
    >
      <h2>
        <button
          type="button"
          onClick={() => {
            if (collapsed) onExpand?.();
            setCollapsed(!collapsed);
          }}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "조건 선택 펼치기" : "조건 선택 접기"}
          className={cn(
            "flex w-full min-h-11 items-center justify-between gap-2 px-4 text-left",
            collapsed ? "py-3" : "pt-4 pb-3",
          )}
        >
          {collapsed && complete ? (
            <span className="flex min-w-0 items-center gap-2">
              <MapPin className="size-4 shrink-0 text-brand" aria-hidden="true" />
              <span className="truncate text-base font-extrabold text-foreground">
                {values.neighborhood} · {values.category} · {values.radius}
              </span>
            </span>
          ) : (
            <span className="flex min-w-0 items-center gap-2.5">
              <Mascot mood="thinking" className="size-9" />
              <span className="min-w-0">
                <span className="block text-xs text-ink-500">상권 · 업종 · 반경</span>
                <span className="block text-base leading-snug font-extrabold text-foreground">어디서 시작할까요?</span>
              </span>
            </span>
          )}
          <span className="inline-flex shrink-0 items-center gap-1 text-sm font-bold text-ink-500">
            {collapsed && complete && <span className="text-primary">조건 변경</span>}
            {collapsed ? (
              <ChevronDown className="size-5" aria-hidden="true" />
            ) : (
              <ChevronUp className="size-5" aria-hidden="true" />
            )}
          </span>
        </button>
      </h2>

      {!collapsed && (
        <div className="flex flex-col min-h-0">
          <div className="grid grid-cols-3 gap-2 px-4">
            {STEPS.map((e, i) => {
              const active = step === e.id;
              return (
                <button
                  type="button"
                  aria-expanded={active}
                  aria-controls={`entry-options-${e.id}`}
                  onClick={() => {
                    if (picking) onPickingChange(false);
                    setStep(active ? null : e.id);
                  }}
                  className={cn(
                    "min-h-14 rounded-2xl border px-1.5 py-2 text-center transition-colors",
                    active ? "border-brand-light bg-primary-soft" : "border-border bg-card hover:border-brand-300",
                  )}
                  key={e.id}
                >
                  <span className={cn("block text-sm font-extrabold", active ? "text-primary" : "text-foreground")}>
                    <span className="tabular-nums">{i + 1}.</span> {e.label}
                  </span>
                  <span
                    className={cn(
                      "mt-0.5 block truncate text-xs",
                      values[e.id] ? "font-bold text-ink-600" : "text-ink-400",
                    )}
                  >
                    {values[e.id] ?? "선택해 주세요"}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="min-h-0 overflow-y-auto px-4 pt-3">
            {step === "neighborhood" && (
              <div id="entry-options-neighborhood" className={STEP_MOTION}>
                <AreaSearchStep
                  selected={draft.neighborhood}
                  onSelect={(area) => pick({ neighborhood: area, pin: INITIAL_PIN }, "neighborhood")}
                  onLocate={onLocate}
                  picking={picking}
                  onPickingChange={onPickingChange}
                />
              </div>
            )}
            {step === "category" && (
              <div id="entry-options-category" className={cn("space-y-2", STEP_MOTION)}>
                <p className="text-xs text-ink-500">여러 개 고를 수 있어요. 고르지 않으면 외식 9종 전체를 봐요.</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    aria-pressed={draft.categories.length === 0}
                    onClick={() => pick({ categories: [] }, "category")}
                    className={cn(CHIP, draft.categories.length === 0 ? CHIP_ON : CHIP_OFF)}
                  >
                    전체
                  </button>
                  {CATEGORIES.map((e) => {
                    const s = draft.categories.some((c) => c.id === e.id);
                    return (
                      <button
                        type="button"
                        aria-pressed={s}
                        onClick={() => pick({ categories: toggleCategory(draft.categories, e) }, "category")}
                        className={cn(CHIP, s ? CHIP_ON : CHIP_OFF)}
                        key={e.id}
                      >
                        {e.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {step === "radius" && (
              <div id="entry-options-radius" className={cn("grid grid-cols-4 gap-2", STEP_MOTION)}>
                {RADIUS_OPTIONS.map((e) => (
                  <button
                    type="button"
                    aria-pressed={draft.radiusM === e.value}
                    onClick={() => pick({ radiusM: e.value }, "radius")}
                    className={cn(CHIP, "px-0 tabular-nums", draft.radiusM === e.value ? CHIP_ON : CHIP_OFF)}
                    key={e.value}
                  >
                    {e.label}
                  </button>
                ))}
              </div>
            )}
            {step === null && <p className="text-sm text-ink-500">항목을 누르면 고를 수 있는 옵션이 나와요.</p>}
          </div>

          <div className="p-4 space-y-2">
            <button
              type="button"
              onClick={analyze}
              disabled={!complete}
              className="flex min-h-12 w-full items-center justify-center rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-line-strong disabled:text-ink-400"
            >
              분석하기
            </button>
            {!applied && <p className="text-center text-xs text-ink-400">관심 상권을 고르면 바로 지도에 보여 드려요</p>}
          </div>
        </div>
      )}
    </section>
  );
}
