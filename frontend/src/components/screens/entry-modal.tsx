"use client";

import {
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Clock,
  Crosshair,
  LocateFixed,
  MapPin,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { AddressCandidates, candidateId } from "@/components/address-candidates";
import { useSheetDrag } from "@/hooks/use-sheet-drag";
import { SampleDataBadge } from "@/components/feedback/sample-data";
import { Mascot } from "@/components/mascot";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAppMode } from "@/hooks/use-app-mode";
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
import {
  addRecentArea,
  loadRecentAreas,
  recentKey,
  removeRecentArea,
  saveRecentAreas,
  type RecentArea,
} from "@/lib/recent-area-search";
import { locateInSample } from "@/lib/sample-location";
import { APP_OVERLAY_ZOOM } from "@/lib/app-mode";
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
  /** 조건을 처음 상태로 되돌린다. 앱에서는 분석하기 왼쪽에 되돌리기 아이콘으로 보인다 (SCRUM-238) */
  onReset?: () => void;
  /** 앱: 바뀌면(분석하기) 창을 펼치고 분석 결과 화면으로 넘어간다 (SCRUM-238 비교안) */
  resultsKey?: number;
  /** 앱: 보여 줄 분석 결과가 있는지. 없으면 결과 화면으로 넘어가지 않는다 */
  hasResults?: boolean;
  /** 앱: 분석 결과를 그릴 자리. 지도 화면이 이 자리에 상권 요약·매장 목록을 그린다 */
  resultSlotRef?: (element: HTMLElement | null) => void;
};

/** 앱 접힌 창의 조건 칩 이름 */
const CHIP_LABEL: Record<StepId, string> = { neighborhood: "관심상권", category: "업종", radius: "분석반경" };

const STEPS: { id: StepId; label: string }[] = [
  { id: "neighborhood", label: "관심 상권" },
  { id: "category", label: "업종 선택" },
  { id: "radius", label: "분석 반경" },
];

/** SCRUM-191 시안의 선택 칩 (지원정책 분야 칩과 같은 모양) */
const CHIP = "min-h-11 rounded-full border px-4 text-sm font-bold transition-colors";
const CHIP_ON = "border-primary bg-primary text-primary-foreground";
const CHIP_OFF =
  "border-input bg-card text-ink-600 hover:border-brand-light app:border-line-strong app:bg-field app:text-foreground";
/** 추천 상권 칩. 한 줄에 3개씩 두고 구·동을 두 줄로 보여 패널 너비를 채운다 */
const AREA_CHIP = "min-h-11 min-w-0 rounded-2xl border px-2 py-1.5 text-center transition-colors";

/** 앱: 업종 칩 10개가 지도를 덜 가리도록 낮게 그린다 (SCRUM-238) */
/** 앱: 업종 칩은 격자 칸을 채운다 (높이는 줄 높이에 맞춘다) */
const CATEGORY_CHIP_FILL = "app:h-auto app:min-h-11 app:rounded-2xl app:px-1 app:text-[calc(13px/0.85)]";

/**
 * 앱: 펼친 카드 안의 칩·입력칸·버튼을 단계 탭(높이 32px, 글자 13px, 알약형)과 같은 굵기로 맞춘다 (SCRUM-238).
 * 카드 내용은 APP_OVERLAY_ZOOM(0.85)으로 줄어들므로 그만큼 나눠 둔다.
 */
const APP_PILL_H = "app:h-[calc(2rem/0.85)] app:min-h-0 app:py-0 app:rounded-full";
const APP_PILL_TEXT = "app:text-[calc(13px/0.85)]";
/**
 * 앱: 상권 검색창. 다른 칸과 같은 높이의 알약형, 옅은 베이지 바탕으로 둔다.
 * 글자는 16px 그대로 둔다(그보다 작으면 iOS 가 입력할 때 화면을 확대한다)
 */
const APP_SEARCH_INPUT =
  "app:h-[calc(2.5rem/0.85)] app:min-h-0 app:rounded-full app:border-line-strong app:bg-field app:text-[calc(16px/0.85)]";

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
/** coords 는 검색 후보(카카오)의 정확한 좌표다. 진단에 그대로 보낸다 (SCRUM-298) */
export type LocatedArea = {
  neighborhood: Neighborhood;
  pin: Point;
  address?: string;
  label?: string;
  coords?: { lat: number; lng: number };
};

/** 검색 결과가 모두 서울 밖일 때 */
export const SEOUL_ONLY_MESSAGE =
  "서울시 주소만 검색할 수 있어요. 지금은 서울 외식업 상권만 분석해요. 서울 안의 주소나 상호로 다시 찾아 주세요.";

/** 검색 후보를 서울과 서울 밖으로 나눈다. 서울 후보만 목록에 보여 준다 */
export function splitSeoulCandidates<T extends Pick<GeocodeResult, "address">>(
  items: readonly T[],
): { seoul: T[]; outsideCount: number } {
  const seoul = items.filter((item) => isSeoulAddress(item.address));
  return { seoul, outsideCount: items.length - seoul.length };
}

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
  return {
    kind: "found",
    location: {
      ...found,
      address: item.address,
      label: candidateLabel(item),
      coords: { lat: item.lat, lng: item.lng },
    },
  };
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
  /** 입력 전에 보여 줄 내용 (추천 상권, 앱 검색 창에서는 최근 검색) */
  idle: ReactNode;
  /** 입력칸 모양. 기본은 분석창 안의 앱 알약형 */
  inputClassName?: string;
  /** 검색 결과에서 고른 곳. 앱 검색 창이 최근 검색에 남긴다 */
  onPicked?: (entry: RecentArea) => void;
};

/** 예시 모드: 예시 동 이름으로 찾는다 (카카오 키가 없을 때) */
function SampleAreaSearch({
  selected,
  onSelect,
  between,
  idle,
  inputClassName = APP_SEARCH_INPUT,
  onPicked,
}: SearchSlots & { selected: Neighborhood | null; onSelect: (area: Neighborhood) => void }) {
  const searcher = getAreaSearcher();
  const inputId = useId();
  const [query, setQuery] = useState("");
  const [state, setState] = useState<SearchState>({ kind: "idle" });
  // 후보에서 고른 이름이 입력창에 들어간 상태면 다시 찾지 않는다
  const [pickedQuery, setPickedQuery] = useState<string | null>(null);
  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length === 0 || trimmed === pickedQuery) return;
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
  }, [trimmed, pickedQuery, searcher]);

  return (
    <div className="space-y-2.5 app:space-y-2">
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
              setPickedQuery(null);
              if (e.target.value.trim().length === 0) setState({ kind: "idle" });
            }}
            placeholder="동 이름으로 검색 (예: 공덕동)"
            autoComplete="off"
            enterKeyHint="search"
            className={cn("min-h-11 rounded-xl pl-9 text-base", inputClassName)}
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
                  onClick={() => {
                    onPicked?.({ type: "area", label: area.name, dongCode: area.dongCode });
                    onSelect(area);
                    setQuery(area.name);
                    setPickedQuery(area.name.trim());
                    setState({ kind: "idle" });
                  }}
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
  inputClassName = APP_SEARCH_INPUT,
  onPicked,
}: SearchSlots & { geocoder: Geocoder; onLocate: (location: LocatedArea) => void }) {
  const inputId = useId();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [closedQuery, setClosedQuery] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [active, setActive] = useState({ query: "", index: -1 });
  const trimmed = query.trim();
  const { state, searchNow, retry } = useAddressAutocomplete(geocoder, query, closedQuery === trimmed);

  // 서울시 대상 서비스라 서울 밖 후보는 목록에서 뺀다. 모두 서울 밖이면 서울 주소만 찾을 수 있다고 알린다
  const { seoul: items, outsideCount } = splitSeoulCandidates(state.kind === "results" ? state.items : []);
  const activeIndex = state.kind === "results" && active.query === state.query ? active.index : -1;
  const open = state.kind === "results" && items.length > 0;

  function choose(item: GeocodeResult) {
    const result = locateCandidate(item);
    if (result.kind === "found") {
      // 고른 이름을 입력창에 보여 준다. 같은 값으로 후보가 다시 열리지 않게 닫아 둔다
      const label = candidateLabel(item);
      setQuery(label);
      setClosedQuery(label.trim());
      setNotice(null);
      const { kind, name, address, lat, lng } = item;
      onPicked?.({
        type: "place",
        label: candidateLabel(item),
        place: { kind, address, lat, lng, ...(name && { name }) },
      });
      onLocate(result.location);
    } else {
      setClosedQuery(trimmed);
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
    <div className="space-y-2.5 app:space-y-2">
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
            className={cn("min-h-11 rounded-xl pl-9 text-base", inputClassName)}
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
      ) : state.kind === "results" && items.length === 0 && outsideCount > 0 ? (
        <p
          role="alert"
          className="flex items-start gap-1.5 rounded-xl bg-warning-soft px-3 py-2.5 text-sm text-warning-700"
        >
          <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {SEOUL_ONLY_MESSAGE}
        </p>
      ) : state.kind === "results" && items.length === 0 ? (
        <p className="text-sm text-ink-500">
          찾는 주소나 상호가 없어요. 도로명(예: 마포대로 92)이나 상호로 다시 찾거나, 지도를 길게 눌러 골라 주세요.
        </p>
      ) : open ? (
        <>
          <AddressCandidates id={listId} items={items} activeIndex={activeIndex} onChoose={choose} />
          {outsideCount > 0 && (
            <p className="text-xs text-ink-500">
              서울 밖 결과 {outsideCount}건은 빼고 보여 드려요. 서울시 주소만 검색할 수 있어요.
            </p>
          )}
        </>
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
  const inApp = useAppMode();
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  // 앱: `주소 검색`을 누르면 화면 가운데에 검색 창을 띄우고 최근 검색을 함께 보여 준다
  const [searchOpen, setSearchOpen] = useState(false);
  const [recent, setRecent] = useState<RecentArea[]>([]);
  const [recentNotice, setRecentNotice] = useState<string | null>(null);

  function openSearch() {
    setRecent(loadRecentAreas());
    setRecentNotice(null);
    setSearchOpen(true);
  }

  function updateRecent(next: RecentArea[]) {
    saveRecentAreas(next);
    setRecent(next);
  }

  /** 최근 검색을 누르면 검색 결과를 고른 것과 같이 반영하고 창을 닫는다 */
  function pickRecent(entry: RecentArea) {
    if (entry.type === "area") {
      const area = NEIGHBORHOODS.find((item) => item.dongCode === entry.dongCode);
      if (!area) {
        updateRecent(removeRecentArea(recent, recentKey(entry)));
        return;
      }
      updateRecent(addRecentArea(recent, entry));
      setSearchOpen(false);
      onSelect(area);
      return;
    }
    const result = locateCandidate(entry.place);
    if (result.kind !== "found") {
      setRecentNotice(result.kind === "outside" ? OUTSIDE_REGION_MESSAGE : SAMPLE_MAP_OUTSIDE_MESSAGE);
      return;
    }
    updateRecent(addRecentArea(recent, entry));
    setSearchOpen(false);
    onLocate(result.location);
  }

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
        className={cn(AREA_CHIP, APP_PILL_H, s ? CHIP_ON : CHIP_OFF)}
        key={area.dongCode}
      >
        <span className={cn("block text-xs app:hidden", s ? "text-primary-foreground/80" : "text-ink-400")}>
          {area.gu.replace(/구$/, "")}
        </span>
        <span className={cn("block truncate text-sm font-bold", APP_PILL_TEXT)}>{area.shortName}</span>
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

  const error = locateError && (
    <p role="alert" className="text-sm text-destructive">
      {locateError}
    </p>
  );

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
      {error}
      <p className="text-xs text-ink-400">
        지도를 0.6초 길게 눌러도(마우스 왼쪽 버튼·터치) 그 자리를 관심 상권으로 골라요.
      </p>
    </>
  );

  const idle = (
    <div className="space-y-2 app:space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-ink-500">추천 상권</span>
        <SampleDataBadge className="app:py-0" />
      </div>
      <div className="grid grid-cols-3 gap-2 app:gap-1.5">{NEIGHBORHOODS.map(chip)}</div>
    </div>
  );

  // 앱: 넓은 `주소 검색`과 글자만큼 좁은 `지도에서 선택`을 한 줄에 두고(현재 위치는 지도 오른쪽 아래 GPS 버튼으로), 그 아래 추천 상권.
  // 주소 검색은 가운데 창에서 한다. 사이드바 돋보기는 분석기록 검색이라, 관심 상권은 여기서 찾는다
  if (inApp) {
    const recentList = (
      <div className="space-y-1.5">
        <div className="flex min-h-8 items-center justify-between gap-2">
          <span className="text-xs font-bold text-ink-500">최근 검색</span>
          {recent.length > 0 && (
            <button
              type="button"
              onClick={() => updateRecent([])}
              className="relative px-1 text-xs font-bold text-ink-400 after:absolute after:-inset-2.5 after:content-[''] hover:text-primary"
            >
              전체 삭제
            </button>
          )}
        </div>
        {recentNotice && (
          <p role="alert" className="text-sm text-destructive">
            {recentNotice}
          </p>
        )}
        {recent.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-400">최근 검색 기록이 없어요.</p>
        ) : (
          <ul aria-label="최근 검색" className="divide-y divide-border">
            {recent.map((entry) => {
              const key = recentKey(entry);
              const sub = entry.type === "place" && entry.place.address !== entry.label ? entry.place.address : null;
              return (
                <li key={key} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => pickRecent(entry)}
                    className="flex min-h-12 min-w-0 flex-1 items-center gap-2.5 py-1.5 text-left"
                  >
                    <Clock className="size-4 shrink-0 text-ink-400" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-bold text-foreground">{entry.label}</span>
                      {sub && <span className="block truncate text-xs text-ink-500">{sub}</span>}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => updateRecent(removeRecentArea(recent, key))}
                    aria-label={`${entry.label} 최근 검색에서 지우기`}
                    className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-400 transition-colors hover:bg-secondary hover:text-foreground"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
    const remember = (entry: RecentArea) => updateRecent(addRecentArea(loadRecentAreas(), entry));
    const dialogInput = "app:h-12 app:min-h-0 app:rounded-full app:border-line-strong app:bg-field";

    return (
      <div className="space-y-2">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-1.5">
          <button
            type="button"
            onClick={openSearch}
            aria-haspopup="dialog"
            className={cn(
              "flex h-[calc(2.5rem/0.85)] min-w-0 items-center gap-1.5 rounded-full border border-line-strong bg-field px-3.5 text-left text-[calc(14px/0.85)] font-bold text-ink-500",
            )}
          >
            <Search className="size-[calc(1rem/0.85)] shrink-0 text-ink-400" aria-hidden="true" />
            <span className="truncate">주소 검색</span>
          </button>
          <button
            type="button"
            onClick={() => onPickingChange(true)}
            className="flex h-[calc(2.5rem/0.85)] items-center justify-center gap-1 rounded-full border border-brand-200 bg-primary-soft px-3 text-[calc(13px/0.85)] font-bold whitespace-nowrap text-primary transition-colors hover:bg-brand-100"
          >
            <Crosshair className="size-[calc(1rem/0.85)] shrink-0" aria-hidden="true" />
            <span>지도에서 선택</span>
          </button>
        </div>
        {idle}

        <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
          <DialogContent
            aria-describedby={undefined}
            className="flex max-h-[min(560px,calc(100dvh-2rem))] min-h-[min(420px,calc(100dvh-2rem))] flex-col gap-3 p-5"
          >
            <DialogTitle className="pr-10 text-lg font-extrabold">주소 검색</DialogTitle>
            <div className="min-h-0 flex-1">
              {geocoder.isSample ? (
                <SampleAreaSearch
                  selected={selected}
                  onSelect={(area) => {
                    setSearchOpen(false);
                    onSelect(area);
                  }}
                  between={null}
                  idle={recentList}
                  inputClassName={dialogInput}
                  onPicked={remember}
                />
              ) : (
                <KakaoAreaSearch
                  geocoder={geocoder}
                  onLocate={(location) => {
                    setSearchOpen(false);
                    onLocate(location);
                  }}
                  between={null}
                  idle={recentList}
                  inputClassName={dialogInput}
                  onPicked={remember}
                />
              )}
            </div>
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  return geocoder.isSample ? (
    <SampleAreaSearch selected={selected} onSelect={onSelect} between={between} idle={idle} />
  ) : (
    <KakaoAreaSearch geocoder={geocoder} onLocate={onLocate} between={between} idle={idle} />
  );
}

/** 걷는 속도 1분에 80m(일반적인 보행 속도 시속 약 4.8km)로 잡은 반경까지의 걷는 시간 (분, 반올림) */
export function walkMinutes(radiusM: number): number {
  return Math.max(1, Math.round(radiusM / 80));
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
  onReset,
  resultsKey = 0,
  hasResults = false,
  resultSlotRef,
}: EntryModalProps) {
  const [step, setStep] = useState<StepId | null>(null);
  // 마지막으로 연 단계. 앱에서 분석 결과 → `조건`으로 돌아오거나 접힌 창을 다시 펼칠 때 그 단계 옵션을 그대로 보여 준다
  const lastStepRef = useRef<StepId>("neighborhood");
  useEffect(() => {
    if (step !== null) lastStepRef.current = step;
  }, [step]);
  const inApp = useAppMode();
  // null 이면 아직 사용자가 접거나 펼치지 않은 상태. 앱에서는 지도가 먼저 보이도록 접어서 시작한다 (SCRUM-238)
  const [collapsedState, setCollapsed] = useState<boolean | null>(null);
  const collapsed = collapsedState ?? inApp;
  const complete = isCompleteDraft(draft);
  // 웹: 다 고른 뒤 접으면 제목 자리에 고른 조건을 보여 준다 (앱은 접힌 창에 조건 칩을 따로 둔다)
  const showSummary = collapsed && complete;

  // 처음 세 항목을 다 골랐을 때·분석하기·분석 창을 펼칠 때 화면이 접는다
  const [seenCollapseKey, setSeenCollapseKey] = useState(collapseKey);
  if (seenCollapseKey !== collapseKey) {
    setSeenCollapseKey(collapseKey);
    setStep(null);
    setCollapsed(true);
  }

  // 앱: 같은 창 안에서 조건 ↔ 분석 결과를 옆으로 넘긴다. back 은 결과에서 조건으로 돌아왔는지(왼쪽에서 들어온다)
  const [pane, setPane] = useState<"conditions" | "results">("conditions");
  const [back, setBack] = useState(false);
  const [seenResultsKey, setSeenResultsKey] = useState(resultsKey);
  if (seenResultsKey !== resultsKey) {
    setSeenResultsKey(resultsKey);
    if (inApp) {
      setPane("results");
      setBack(false);
      setCollapsed(false);
    }
  }
  const showResults = inApp && hasResults && pane === "results";

  /** 앱: 접힌 창을 펼친다. 조건 화면으로 펼칠 때는 마지막으로 연 단계(처음이면 관심 상권)의 옵션을 바로 보여 준다 */
  function expandSheet() {
    onExpand?.();
    if (pane === "conditions" && step === null) setStep(lastStepRef.current);
    setCollapsed(false);
  }
  const { sheetRef, sheetDragProps } = useSheetDrag({
    enabled: inApp,
    collapsed,
    onExpand: expandSheet,
    onCollapse: () => setCollapsed(true),
  });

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

  /**
   * 앱: 세 단계를 한 칸에 겹친다. 지금 단계가 아니면 보이지 않고 누르거나 읽히지 않는다.
   * 웹은 지금 단계만 그리므로 아무것도 붙이지 않는다.
   */
  function stepLayer(id: StepId): { className?: string; inert?: boolean; "aria-hidden"?: boolean } {
    if (!inApp) return {};
    const hidden = step !== id;
    return {
      // 안 보이는 단계는 투명도까지 0 으로 둔다. 안드로이드 웹뷰가 visibility 만 바뀐 층을 늦게 다시 그려 이전 단계가 잠깐 겹쳐 보이는 일을 막는다
      className: cn("[grid-area:1/1]", hidden && "invisible opacity-0 motion-safe:animate-none"),
      inert: hidden || undefined,
      "aria-hidden": hidden || undefined,
    };
  }

  function toggleStep(id: StepId) {
    if (picking) onPickingChange(false);
    setStep(step === id ? null : id);
  }

  function analyze() {
    onPickingChange(false);
    onAnalyze();
  }

  // 앱에서 펼친 동안: 현위치 버튼을 숨긴다. 지도는 가리지 않아 고르면서 움직이고 길게 눌러 고를 수 있다 (SCRUM-238)
  const appOpen = inApp && !collapsed;
  // 앱은 창이 아래에 있어 위로 펼친다. 화살표도 웹과 반대로 둔다
  const ExpandIcon = inApp ? ChevronUp : ChevronDown;
  const FoldIcon = inApp ? ChevronDown : ChevronUp;

  return (
    <>
      <section
        ref={sheetRef}
        {...sheetDragProps}
        aria-label="상권 · 업종 · 반경 선택"
        data-coach="explore-panel"
        data-entry-open={appOpen || undefined}
        // 앱: 분석 결과가 화면 위쪽까지 펼쳐졌다. 현위치 버튼을 숨기는 데 쓴다
        data-entry-full={(showResults && appOpen) || undefined}
        className={cn(
          "absolute top-3 right-3 left-3 z-30 flex max-h-[calc(100%-24px)] flex-col overflow-hidden rounded-[22px] border border-line-warm bg-white/95 shadow-lifted backdrop-blur-md md:right-auto md:w-[340px]",
          // 앱: 네이버 지도처럼 화면 아래 좌우·바닥에 꽉 붙은 창 (SCRUM-238 비교안). 떠 있는 하단 탭바가 이 창 위에 겹쳐 뜬다.
          // 탭바가 가리는 만큼(탭바 높이 + 바닥 여백) 안쪽 아래를 비우고, 펼치면 같은 자리에서 위로만 늘어난다.
          // 펼친 창은 탭바 위로 화면의 60%까지만 차지해 지도가 보이게 하고, 넘치는 내용은 창 안에서 스크롤한다
          // 앱: 창은 안쪽 조건 칩·분석 결과 카드와 같은 흰 바탕(불투명)으로 두어 색이 어긋나지 않게 한다.
          // 위에 뜬 탭바와는 테두리·진한 그림자로 구분한다. 흐림(backdrop-blur)은 안드로이드 웹뷰를 느리게 해 쓰지 않는다
          "app:border-border app:bg-white app:backdrop-blur-none",
          "app:top-auto app:right-0 app:bottom-0 app:left-0 app:border-x-0 app:border-b-0 app:pb-[calc(var(--tabbar-h)+var(--tabbar-bottom)+0.25rem)] app:shadow-float",
          // 분석 결과는 한 화면에 다 보이도록 위쪽 메뉴·홈 버튼 아래까지 늘린다
          showResults && !collapsed
            ? "app:max-h-[calc(100%-var(--edge)*2-var(--ctrl-h)-var(--safe-top))]"
            : "app:max-h-[calc(60%+var(--tabbar-space))]",
          "app:rounded-t-card app:rounded-b-none",
          // 앱: 창을 자기 층(will-change)에 따로 둔다. 지도 위에 뜬 다른 요소(탭바 등)와 한 층으로 묶이면
          // 지도가 움직일 때마다 그 층이 다시 그려지며 창(분석하기 줄 포함)이 깜빡인다
          "app:will-change-transform",
          // 앱: 접힌 창은 어디서 끌어도 펼친다(useSheetDrag). 끄는 손가락에 화면이 같이 움직이지 않게 막는다
          inApp && collapsed && "touch-none",
        )}
      >
        {inApp && (
          // 앱: 창 위 가운데 손잡이(─). 위아래로 끌어 펼치거나 접는다(useSheetDrag).
          // 끌지 않고 누르거나 키보드로 눌러도 펼치고 접을 수 있게 버튼으로 둔다 (WCAG 2.5.7)
          <button
            type="button"
            data-sheet-drag=""
            onClick={() => {
              if (collapsed) expandSheet();
              else setCollapsed(true);
            }}
            aria-expanded={!collapsed}
            aria-label={
              collapsed
                ? hasResults && pane === "results"
                  ? "분석 결과 펼치기"
                  : "조건 선택 펼치기"
                : showResults
                  ? "분석 결과 접기"
                  : "조건 선택 접기"
            }
            // 손잡이 막대는 작아도 끄는 영역은 창 폭 전체·높이 32px 로 둔다(창이 바깥을 잘라 위로는 넓힐 수 없다).
            // 끄는 동안 지도·화면이 같이 움직이지 않게 touch-none
            className="flex h-8 w-full shrink-0 cursor-grab touch-none items-center justify-center active:cursor-grabbing"
          >
            <span aria-hidden="true" className="h-1 w-10 rounded-full bg-line-strong" />
          </button>
        )}
        {showResults && appOpen ? (
          // 앱: 분석하기를 누르면 조건 화면이 왼쪽으로 넘어가고 분석 결과가 오른쪽에서 들어온다 (SCRUM-238 비교안)
          <div className="flex min-h-0 flex-col motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-1/2 motion-safe:duration-300 motion-safe:ease-out">
            <div className="flex h-11 shrink-0 items-center gap-1 pr-1 pl-1">
              <button
                type="button"
                onClick={() => {
                  setPane("conditions");
                  setBack(true);
                  // 분석하기를 누르면 단계가 닫히므로, 마지막으로 고르던 단계의 옵션을 다시 열어 둔다
                  if (step === null) setStep(lastStepRef.current);
                }}
                aria-label="조건으로 돌아가기"
                className="inline-flex h-10 shrink-0 items-center gap-0.5 rounded-full pr-2.5 pl-1.5 text-[13px] font-bold text-ink-600 transition-colors hover:bg-secondary"
              >
                <ChevronLeft className="size-5" aria-hidden="true" />
                조건
              </button>
              <h2 className="min-w-0 flex-1 truncate pr-3 text-center text-sm font-extrabold text-foreground">
                {values.neighborhood ?? "관심 상권"} · {values.category} · {values.radius}
              </h2>
            </div>
            <div ref={resultSlotRef} className="min-h-0 flex-1 overflow-y-auto border-t border-border" />
          </div>
        ) : (
          <div
            key={back ? "back" : "first"}
            className={cn(
              "contents",
              // 앱: 결과에서 돌아오면 조건 화면이 왼쪽에서 들어온다
              appOpen &&
                back &&
                "flex min-h-0 flex-col motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-left-1/2 motion-safe:duration-300 motion-safe:ease-out",
            )}
          >
            {appOpen ? (
              // 앱: 펼치면 제목 줄 대신 단계 탭을 알약 모양 한 줄로 두어 옵션이 들어갈 자리를 넓힌다 (SCRUM-238)
              // 이 줄을 위아래로 끌어도 창을 접는다(useSheetDrag). 끄는 동안 화면이 같이 움직이지 않게 touch-none
              <div data-sheet-drag="" className="flex h-11 shrink-0 touch-none items-center gap-2 px-3">
                <h2 className="sr-only">상권 · 업종 · 반경 선택</h2>
                {STEPS.map((e) => {
                  const active = step === e.id;
                  return (
                    <button
                      type="button"
                      aria-expanded={active}
                      aria-controls={`entry-options-${e.id}`}
                      aria-label={`${e.label}: ${values[e.id] ?? "선택해 주세요"}`}
                      onClick={() => toggleStep(e.id)}
                      className={cn(
                        "h-8 min-w-0 flex-1 truncate rounded-full border px-2 text-[13px] font-bold transition-colors",
                        // 흰 창 위에서도 칸이 보이도록 고르지 않은 칸은 옅은 베이지 바탕 + 진한 테두리로 둔다
                        active
                          ? "border-primary bg-primary-soft text-primary"
                          : values[e.id]
                            ? "border-line-strong bg-field text-foreground"
                            : "border-line-strong bg-field text-ink-500",
                      )}
                      key={e.id}
                    >
                      {values[e.id] ?? e.label}
                    </button>
                  );
                })}
              </div>
            ) : inApp && collapsed ? (
              // 앱: 접힌 창은 제목 줄 + 조건 칩 3개(같은 크기) + 분석하기 한 줄 (SCRUM-238 비교안)
              <div className="space-y-2 px-3.5 pb-2">
                <h2>
                  <button
                    type="button"
                    onClick={expandSheet}
                    aria-expanded={false}
                    aria-label={hasResults && pane === "results" ? "분석 결과 펼치기" : "조건 선택 펼치기"}
                    className="flex h-8 w-full items-center gap-2 text-left"
                  >
                    <Mascot mood="thinking" className="size-7 shrink-0" />
                    <span className="truncate text-base font-extrabold text-foreground">
                      {hasResults && pane === "results" ? "분석 결과 보기" : "어디서 시작할까요?"}
                    </span>
                  </button>
                </h2>
                {/* 칩 3개는 같은 너비·높이로 둔다. 값이 길면 줄임표로 줄이고, 누르면 그 단계를 펼친다 */}
                <div className="flex items-center gap-1.5">
                  <div className="grid min-w-0 flex-1 grid-cols-3 gap-1.5">
                    {STEPS.map((e) => (
                      <button
                        type="button"
                        key={e.id}
                        onClick={() => {
                          onExpand?.();
                          setPane("conditions");
                          setBack(false);
                          setStep(e.id);
                          setCollapsed(false);
                        }}
                        aria-label={`${e.label}: ${values[e.id] ?? "선택해 주세요"}`}
                        // 375px 에서 `관심상권: 연남동` 한 줄은 잘리므로 이름과 값을 두 줄로 둔다. 높이 44px(터치 영역)
                        className="flex h-11 min-w-0 flex-col items-center justify-center rounded-2xl border border-line-strong bg-field px-2 transition-colors hover:bg-primary-soft"
                      >
                        <span className="text-[11px] leading-tight text-ink-600">{CHIP_LABEL[e.id]}</span>
                        <span
                          className={cn(
                            "w-full truncate text-center text-[13px] leading-tight font-bold",
                            values[e.id] ? "text-foreground" : "text-ink-500",
                          )}
                        >
                          {values[e.id] ?? "선택"}
                        </span>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={analyze}
                    disabled={!complete}
                    data-coach="explore-analyze"
                    className="h-11 shrink-0 rounded-2xl bg-primary px-3.5 text-sm font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-line-strong disabled:text-ink-400"
                  >
                    분석하기
                  </button>
                </div>
              </div>
            ) : (
              <h2 className="relative">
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
                    // 앱: 접혀도 펼쳐도 제목 줄은 계정 버튼과 같은 높이로 두어 접기 화살표가 같은 자리에 있게 한다
                    "app:h-ctrl app:min-h-0 app:py-0",
                  )}
                >
                  {showSummary ? (
                    <span className="flex min-w-0 items-center gap-2">
                      <MapPin className="size-4 shrink-0 text-brand" aria-hidden="true" />
                      <span className="truncate text-base font-extrabold text-foreground app:text-sm">
                        {values.neighborhood ?? "관심 상권 선택"} · {values.category} · {values.radius}
                      </span>
                    </span>
                  ) : (
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Mascot mood="thinking" className="size-9 app:size-7" />
                      <span className="min-w-0">
                        <span className="block text-xs text-ink-500 app:hidden">상권 · 업종 · 반경</span>
                        <span className="block text-base leading-snug font-extrabold text-foreground app:text-sm">
                          어디서 시작할까요?
                        </span>
                      </span>
                    </span>
                  )}
                  <span className="inline-flex shrink-0 items-center gap-1 text-sm font-bold text-ink-500 app:text-[13px]">
                    {showSummary && <span className="text-primary">조건 변경</span>}
                    {collapsed ? (
                      <ExpandIcon className="size-5" aria-hidden="true" />
                    ) : (
                      <FoldIcon className="size-5" aria-hidden="true" />
                    )}
                  </span>
                </button>
              </h2>
            )}

            {!collapsed && (
              <div
                className={cn(
                  "flex flex-col min-h-0",
                  // 앱: 펼친 내용은 같은 비율로 줄이고, 제목 줄 아래로 늘어나듯 보여 준다
                  APP_OVERLAY_ZOOM,
                  "app:motion-safe:animate-in app:motion-safe:fade-in app:motion-safe:slide-in-from-bottom-2 app:motion-safe:duration-200",
                )}
              >
                <div className="grid grid-cols-3 gap-2 px-4 app:hidden">
                  {STEPS.map((e, i) => {
                    const active = step === e.id;
                    return (
                      <button
                        type="button"
                        aria-expanded={active}
                        aria-controls={`entry-options-${e.id}`}
                        onClick={() => toggleStep(e.id)}
                        className={cn(
                          "min-h-14 rounded-2xl border px-1.5 py-2 text-center transition-colors",
                          active
                            ? "border-brand-light bg-primary-soft"
                            : "border-border bg-card hover:border-brand-300",
                        )}
                        key={e.id}
                      >
                        <span
                          className={cn("block text-sm font-extrabold", active ? "text-primary" : "text-foreground")}
                        >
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

                {/* 앱: 세 단계를 같은 칸에 겹쳐 두고 지금 단계만 보인다. 창 높이는 가장 긴 단계(관심 상권)에 맞춰 바뀌지 않고,
                업종·반경은 그 높이를 채우도록 늘린다. 넘치면 안에서 스크롤 */}
                <div className="min-h-0 overflow-y-auto px-4 pt-3 app:grid app:pt-1.5">
                  {(step === "neighborhood" || inApp) && (
                    <div
                      id="entry-options-neighborhood"
                      {...stepLayer("neighborhood")}
                      className={cn(STEP_MOTION, stepLayer("neighborhood").className)}
                    >
                      <AreaSearchStep
                        selected={draft.neighborhood}
                        onSelect={(area) => pick({ neighborhood: area, pin: INITIAL_PIN }, "neighborhood")}
                        onLocate={onLocate}
                        picking={picking}
                        onPickingChange={onPickingChange}
                      />
                    </div>
                  )}
                  {(step === "category" || inApp) && (
                    <div
                      id="entry-options-category"
                      {...stepLayer("category")}
                      className={cn(
                        "space-y-2 app:flex app:flex-col app:gap-2 app:space-y-0",
                        STEP_MOTION,
                        stepLayer("category").className,
                      )}
                    >
                      <p className="text-xs text-ink-500">
                        여러 개 고를 수 있어요. 고르지 않으면 외식 9종 전체를 봐요.
                      </p>
                      {/* 앱: 4칸 격자로 두고 남는 높이를 줄마다 나눠 채운다 */}
                      <div className="flex flex-wrap gap-2 app:grid app:flex-1 app:auto-rows-fr app:grid-cols-4 app:gap-1.5">
                        <button
                          type="button"
                          aria-pressed={draft.categories.length === 0}
                          onClick={() => pick({ categories: [] }, "category")}
                          className={cn(CHIP, CATEGORY_CHIP_FILL, draft.categories.length === 0 ? CHIP_ON : CHIP_OFF)}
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
                              className={cn(CHIP, CATEGORY_CHIP_FILL, s ? CHIP_ON : CHIP_OFF)}
                              key={e.id}
                            >
                              {e.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {(step === "radius" || inApp) && (
                    <div
                      id="entry-options-radius"
                      {...stepLayer("radius")}
                      className={cn("app:flex app:flex-col app:gap-2", STEP_MOTION, stepLayer("radius").className)}
                    >
                      <p className="hidden text-xs text-ink-500 app:block">
                        관심 상권 핀을 중심으로 이 거리 안의 매장을 봐요. 걷는 시간은 1분에 80m 기준이에요.
                      </p>
                      {/* 웹: 한 줄 4칸. 앱: 걷는 시간을 붙인 목록으로 두고 상권 단계 높이를 줄마다 나눠 채운다 */}
                      <div className="grid grid-cols-4 gap-2 app:flex-1 app:auto-rows-fr app:grid-cols-1 app:gap-1.5">
                        {RADIUS_OPTIONS.map((e) => {
                          const on = draft.radiusM === e.value;
                          return (
                            <button
                              type="button"
                              aria-pressed={on}
                              onClick={() => pick({ radiusM: e.value }, "radius")}
                              className={cn(
                                CHIP,
                                "px-0 tabular-nums",
                                "app:flex app:h-auto app:min-h-0 app:items-center app:justify-between app:rounded-2xl app:px-4",
                                on ? CHIP_ON : CHIP_OFF,
                              )}
                              key={e.value}
                            >
                              <span className="app:text-[calc(14px/0.85)]">{e.label}</span>
                              <span
                                className={cn(
                                  "hidden text-[calc(12px/0.85)] font-medium app:inline",
                                  on ? "text-primary-foreground/85" : "text-ink-500",
                                )}
                              >
                                걸어서 약 {walkMinutes(e.value)}분
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {step === null && (
                    <p className="text-sm text-ink-500 app:[grid-area:1/1]">
                      항목을 누르면 고를 수 있는 옵션이 나와요.
                    </p>
                  )}
                </div>

                <div className="p-4 space-y-2 app:pt-2 app:pb-2.5">
                  <div className="flex gap-2">
                    {/* 앱: 초기화는 분석하기 왼쪽에 같은 굵기의 아이콘 버튼으로 둔다 */}
                    {appOpen && onReset && (
                      <button
                        type="button"
                        onClick={onReset}
                        aria-label="초기화"
                        title="초기화"
                        className="inline-flex size-[calc(2rem/0.85)] shrink-0 items-center justify-center rounded-full border border-border bg-card text-ink-500 transition-colors app:border-line-strong app:bg-field hover:border-brand-300 hover:text-primary"
                      >
                        <RotateCcw className="size-5" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={analyze}
                      disabled={!complete}
                      data-coach="explore-analyze"
                      className="flex min-h-12 w-full min-w-0 flex-1 app:h-[calc(2rem/0.85)] app:min-h-0 app:rounded-full app:text-[calc(14px/0.85)] items-center justify-center rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-line-strong disabled:text-ink-400"
                    >
                      분석하기
                    </button>
                  </div>
                  {!applied && (
                    <p className="text-center text-xs text-ink-400 app:hidden">
                      관심 상권을 고르면 바로 지도에 보여 드려요
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </>
  );
}
