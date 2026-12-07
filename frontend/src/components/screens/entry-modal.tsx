"use client";

import {
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleDashed,
  Clock,
  Crosshair,
  LocateFixed,
  Lock,
  MapPin,
  RotateCcw,
  Search,
  UtensilsCrossed,
  X,
} from "lucide-react";
import {
  Fragment,
  useEffect,
  useCallback,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { AddressCandidates, candidateId } from "@/components/address-candidates";
import { useSheetDrag } from "@/hooks/use-sheet-drag";
import { Mascot } from "@/components/mascot";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MascotSpinner } from "@/components/mascot";
import { useAppMode } from "@/hooks/use-app-mode";
import { useNarrowScreen, useWideScreen } from "@/hooks/use-wide-screen";
import {
  getGeocoder,
  isSeoulAddress,
  MIN_QUERY_LENGTH,
  type GeocodeResult,
  type Geocoder,
} from "@/lib/address/geocoder";
import { candidatesAnnouncement, moveActive, useAddressAutocomplete } from "@/lib/address/use-autocomplete";
import { getAreaSearcher } from "@/lib/area-search";
import { isCompleteDraft, type AreaBasis, type EntryDraft } from "@/lib/entry-draft";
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
import { locateNearSample } from "@/lib/sample-location";
import { DEMO_ATTRIBUTE, isDemoRunning } from "@/lib/coach-demo";
import { SHEET_HINT_TIMES_MS, shouldPlaySheetHint } from "@/lib/sheet-hint";
import { isScreenBusy, QUIET_TICKS_SHORT, whenScreenQuiet } from "@/lib/quiet-screen";

/** 하단 시트(앱·좁은 웹)의 펼친 내용 배율. 칩·글자 크기는 이만큼 나눠 둔다 */
export const SHEET_ZOOM = "sheet:[zoom:0.85]";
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
  /** 로그인 전이면 행정동 상권 지표가 잠긴다. 분석 범위에서 행정동을 고를 때 미리 알린다 */
  dongLocked?: boolean;
};

/** 앱 접힌 창의 조건 칩 이름 */
/** 하단 시트 단계 탭의 이름 줄. 아래 줄에 고른 값을 보여 준다 */
const CHIP_LABEL: Record<StepId, string> = { neighborhood: "상권 선택", radius: "분석 범위", category: "업종 선택" };

const STEPS: { id: StepId; label: string }[] = [
  { id: "neighborhood", label: "관심 상권" },
  { id: "radius", label: "분석 범위" },
  { id: "category", label: "업종 선택" },
];

/** SCRUM-191 시안의 선택 칩 (지원정책 분야 칩과 같은 모양) */
export const CHIP = "min-h-11 rounded-full border px-4 text-sm font-bold transition-colors side:min-h-9";
export const CHIP_ON = "border-primary bg-primary text-primary-foreground";
export const CHIP_OFF =
  "border-input bg-card text-ink-600 hover:border-brand-light sheet:border-line-strong sheet:bg-field sheet:text-foreground";
/** 추천 상권 칩. 한 줄에 3개씩 두고 구·동을 두 줄로 보여 패널 너비를 채운다 */
const AREA_CHIP =
  "min-h-11 min-w-0 rounded-2xl border px-2 py-1.5 text-center transition-colors side:flex side:min-h-9 side:items-center side:justify-center side:gap-1 side:rounded-full side:py-0";

/** 앱: 업종 칩 10개가 지도를 덜 가리도록 낮게 그린다 (SCRUM-238) */
/** 앱: 업종 칩은 격자 칸을 채운다 (높이는 줄 높이에 맞춘다) */
/**
 * 하단 시트: 업종 칩은 단계 탭과 같은 굵기의 알약형으로 낮게 두고, 고른 칩은 옅은 바탕 + 테두리 + ✓ 로 가볍게 보여 준다.
 * (여러 개를 고르면 진한 칩이 덩어리로 보여 투박하다)
 */
export const CATEGORY_CHIP_FILL =
  "inline-flex items-center justify-center gap-1 whitespace-nowrap sheet:h-[calc(2.25rem/0.85)] sheet:min-h-0 sheet:gap-0.5 sheet:px-0.5 sheet:text-[clamp(calc(11px/0.85),calc(3.4vw/0.85),calc(13px/0.85))] sheet:tracking-tight";
export const CATEGORY_CHIP_ON_SHEET = "sheet:border-primary sheet:bg-primary-soft sheet:text-primary";
export const CATEGORY_CHIP_OFF_SHEET = "sheet:border-line sheet:bg-white";

/**
 * 앱: 펼친 카드 안의 칩·입력칸·버튼을 단계 탭(높이 32px, 글자 13px, 알약형)과 같은 굵기로 맞춘다 (SCRUM-238).
 * 카드 내용은 SHEET_ZOOM(0.85)으로 줄어들므로 그만큼 나눠 둔다.
 */
const APP_PILL_H = "sheet:h-[calc(2rem/0.85)] sheet:min-h-0 sheet:py-0 sheet:rounded-full";
const APP_PILL_TEXT = "sheet:text-[calc(13px/0.85)]";
/**
 * 앱: 상권 검색창. 다른 칸과 같은 높이의 알약형, 옅은 베이지 바탕으로 둔다.
 * 글자는 16px 그대로 둔다(그보다 작으면 iOS 가 입력할 때 화면을 확대한다)
 */
const APP_SEARCH_INPUT =
  "side:h-10 sheet:h-[calc(2.5rem/0.85)] sheet:min-h-0 sheet:rounded-full sheet:border-line-strong sheet:bg-field sheet:text-[calc(16px/0.85)]";

/** SCRUM-191 시안의 단계 전환 움직임 (진단 입력과 같은 모양) */
export const STEP_MOTION =
  "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4 motion-safe:duration-300";

/** 사이드 패널 단계 제목 줄의 높이(px, h-10). 스크롤하면 제목이 이 간격(top-0·top-10·top-20)으로 차례로 위에 붙는다 */
const SIDE_HEADING_H = 40;
const SIDE_HEADING_TOPS = ["top-0", "top-10", "top-20"] as const;

/**
 * 넓은 화면 사이드 패널: 펼쳐 둔 단계 위의 제목 줄 (번호 · 이름 · 지금 고른 값).
 * 아래로 스크롤해 분석 결과를 보는 동안 엑셀 틀 고정처럼 세 제목이 차례로 위에 쌓여 따라온다.
 * 패널 스크롤 영역의 바로 아래 자식처럼 그려지도록 단계 묶음은 `side:contents` 로 둔다.
 * 위에 붙은(stuck) 제목은 누르면 그 단계로 부드럽게 올라가고, 맨 아래로 붙은 제목에만 옅은 그림자를 둔다
 */
function SideStepHeading({
  index,
  value,
  stuck,
  lastStuck,
  onJump,
}: {
  index: number;
  value: string | null;
  stuck: boolean;
  lastStuck: boolean;
  onJump: (index: number, heading: HTMLElement) => void;
}) {
  const step = STEPS[index];
  if (!step) return null;
  return (
    <h3
      data-side-heading={index}
      className={cn(
        "sticky z-10 !mx-0 mb-2 h-10 border-b bg-card transition-[box-shadow,border-color] duration-300 ease-out",
        SIDE_HEADING_TOPS[index],
        index > 0 && "mt-2",
        lastStuck ? "border-transparent shadow-md" : "border-border",
      )}
    >
      <button
        type="button"
        onClick={(e) => onJump(index, e.currentTarget.parentElement as HTMLElement)}
        aria-label={`${step.label}${value ? `: ${value}` : ""} 로 이동`}
        className="group flex size-full items-center justify-between gap-2 px-4 text-left transition-colors duration-200 hover:bg-primary-soft/60 focus-visible:bg-primary-soft/60 focus-visible:outline-none"
      >
        <span className="flex min-w-0 items-center gap-2 text-[15px] font-extrabold text-foreground">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] text-primary-foreground tabular-nums transition-transform duration-200 group-hover:scale-110">
            {index + 1}
          </span>
          {step.label}
        </span>
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            className={cn(
              "max-w-[9rem] truncate rounded-full px-2.5 py-0.5 text-[13px] font-bold transition-colors duration-300",
              value ? "bg-primary-soft text-primary" : "bg-secondary text-ink-500",
            )}
          >
            {value ?? "선택해 주세요"}
          </span>
          {/* 위에 붙었을 때만 `눌러서 올라가기` 표시가 스르르 나타난다 */}
          <ChevronUp
            className={cn(
              "size-4 shrink-0 text-ink-400 transition-[opacity,transform] duration-300 ease-out",
              stuck ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0",
            )}
            aria-hidden="true"
          />
        </span>
      </button>
    </h3>
  );
}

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

export function radiusLabel(radiusM: RadiusM) {
  return radiusM >= 1000 ? "1km" : `${radiusM}m`;
}

/** 분석 범위 단계의 값. 반경이면 거리, 행정동이면 관심 상권의 행정동 이름(고르기 전이면 `행정동`) */
export function areaValue(draft: EntryDraft): string {
  if (draft.areaBasis === "dong") return draft.neighborhood?.shortName ?? "행정동";
  return radiusLabel(draft.radiusM);
}

const AREA_BASES: { id: AreaBasis; label: string }[] = [
  { id: "radius", label: "반경 기준" },
  { id: "dong", label: "행정동 기준" },
];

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

export const AREA_SEARCH_FAILED_MESSAGE =
  "지금은 주소 검색을 쓸 수 없어요. 지도를 길게 누르거나 현재 위치로 골라 주세요.";

/**
 * 검색 후보를 가장 가까운 예시 동 기준의 핀으로 바꾼다. 서울 밖 주소면 outside.
 * 예시 동에서 멀어도 그 좌표로 고른다 (SCRUM-406). 서울 여부는 화면이 A04 로 다시 확인한다 (카카오의 행정구역 코드는 쓰지 않는다).
 */
export function locateCandidate(
  item: Pick<GeocodeResult, "kind" | "name" | "address" | "lat" | "lng">,
): { kind: "found"; location: LocatedArea } | { kind: "outside" } {
  if (!isSeoulAddress(item.address)) return { kind: "outside" };
  const found = locateNearSample({ lat: item.lat, lng: item.lng });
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
    <div className="space-y-2.5 sheet:space-y-2">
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
          <p className="flex items-center gap-1.5 text-sm text-ink-500">
            <MascotSpinner motion="tilt" />
            상권을 찾는 중이에요…
          </p>
        ) : state.kind === "error" ? (
          <p role="alert" className="text-sm text-destructive">
            검색하지 못했어요. 잠시 뒤 다시 입력해 주세요.
          </p>
        ) : state.items.length === 0 ? (
          <p className="text-sm text-ink-500">찾는 상권이 없어요. 지금은 분석할 수 있는 상권 6곳만 검색돼요.</p>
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
      setNotice(OUTSIDE_REGION_MESSAGE);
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
    <div className="space-y-2.5 sheet:space-y-2">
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
        <p className="flex items-center gap-1.5 text-sm text-ink-500">
          <MascotSpinner motion="tilt" />
          주소를 찾는 중이에요…
        </p>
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
export function AreaSearchStep({
  selected,
  onSelect,
  onLocate,
  picking,
  onPickingChange,
  mapPick = true,
}: {
  selected: Neighborhood | null;
  onSelect: (area: Neighborhood) => void;
  /** 현재 위치·검색으로 고른 곳을 예시 지도의 동·핀으로 바꿔 넘긴다 */
  onLocate: (location: LocatedArea) => void;
  picking: boolean;
  onPickingChange: (picking: boolean) => void;
  /**
   * `지도에서 선택`을 보여 줄지. 지도가 없는 곳(진단 입력의 조건 변경 창)에서는 끈다.
   * 끄면 하단 시트 모양에서도 그 자리에 `현재 위치`를 둔다 (지도의 GPS 버튼이 없으므로)
   */
  mapPick?: boolean;
}) {
  const geocoder = getGeocoder();
  const inApp = useSheetMode();
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  // 앱: `주소 검색`을 누르면 화면 가운데에 검색 창을 띄우고 최근 검색을 함께 보여 준다
  const [searchOpen, setSearchOpen] = useState(false);
  const [recent, setRecent] = useState<RecentArea[]>([]);
  const [recentNotice, setRecentNotice] = useState<string | null>(null);
  // 앱: 검색 창에서 고른 이름. 창을 닫은 뒤 `주소 검색` 칸에 보여 준다. 다른 방법(추천 상권·지도)으로 동이 바뀌면 다시 비운다
  const [searched, setSearched] = useState<{ label: string; dongCode: string } | null>(null);
  const pickedLabel = useRef<string | null>(null);
  const searchedLabel = searched && selected?.dongCode === searched.dongCode ? searched.label : null;

  /** 검색 창에서 고른 곳을 반영하고 창을 닫는다 */
  function finishSearch(dongCode: string, label: string) {
    setSearched({ label, dongCode });
    pickedLabel.current = null;
    setSearchOpen(false);
  }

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
      finishSearch(area.dongCode, entry.label);
      onSelect(area);
      return;
    }
    const result = locateCandidate(entry.place);
    if (result.kind !== "found") {
      setRecentNotice(OUTSIDE_REGION_MESSAGE);
      return;
    }
    updateRecent(addRecentArea(recent, entry));
    finishSearch(result.location.neighborhood.dongCode, entry.label);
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
        <span
          className={cn(
            "block text-xs side:text-[11px] sheet:hidden",
            s ? "text-primary-foreground/80" : "text-ink-400",
          )}
        >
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
      <div className={cn("grid gap-2", mapPick ? "grid-cols-2" : "grid-cols-1")}>
        <button
          type="button"
          onClick={locate}
          disabled={locating}
          className="flex min-h-11 items-center justify-center gap-1.5 rounded-2xl border border-brand-200 bg-primary-soft px-3 text-sm font-bold text-primary transition-colors hover:bg-brand-100 side:min-h-9 side:rounded-full side:text-[13px] disabled:cursor-wait disabled:opacity-60"
        >
          {locating ? <MascotSpinner motion="tilt" /> : <LocateFixed className="size-4" aria-hidden="true" />}
          {locating ? "찾는 중…" : "현재 위치"}
        </button>
        {mapPick && (
          <button
            type="button"
            onClick={() => onPickingChange(true)}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-2xl border border-brand-200 bg-primary-soft px-3 text-sm font-bold text-primary transition-colors hover:bg-brand-100 side:min-h-9 side:rounded-full side:text-[13px]"
          >
            <Crosshair className="size-4" aria-hidden="true" />
            지도에서 선택
          </button>
        )}
      </div>
      {error}
      {/* 사이드 패널: 지도 위에 같은 안내(길게 누르기)가 떠 있어 빼고 높이를 줄인다 */}
      {mapPick && (
        <p className="text-xs text-ink-400 side:hidden">
          지도를 길게 눌러도(마우스 왼쪽 버튼·터치) 그 자리를 관심 상권으로 골라요.
        </p>
      )}
    </>
  );

  const idle = (
    <div className="space-y-2 sheet:space-y-1.5">
      <span className="block text-xs font-bold text-ink-500">추천 상권</span>
      <div className="grid grid-cols-3 gap-2 sheet:gap-1.5">{NEIGHBORHOODS.map(chip)}</div>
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
    const remember = (entry: RecentArea) => {
      pickedLabel.current = entry.label;
      updateRecent(addRecentArea(loadRecentAreas(), entry));
    };
    const dialogInput = "sheet:h-12 sheet:min-h-0 sheet:rounded-full sheet:border-line-strong sheet:bg-field";

    return (
      <div className="space-y-2">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-1.5">
          <button
            type="button"
            onClick={openSearch}
            aria-haspopup="dialog"
            aria-label={searchedLabel ? `주소 검색: ${searchedLabel}` : "주소 검색"}
            className={cn(
              "flex h-[calc(2.5rem/0.85)] min-w-0 items-center gap-1.5 rounded-full border border-line-strong bg-field px-3.5 text-left text-[calc(14px/0.85)] font-bold",
              searchedLabel ? "text-foreground" : "text-ink-500",
            )}
          >
            <Search className="size-[calc(1rem/0.85)] shrink-0 text-ink-400" aria-hidden="true" />
            <span className="truncate">{searchedLabel ?? "주소 검색"}</span>
          </button>
          {mapPick ? (
            <button
              type="button"
              onClick={() => onPickingChange(true)}
              className="flex h-[calc(2.5rem/0.85)] items-center justify-center gap-1 rounded-full border border-brand-200 bg-primary-soft px-3 text-[calc(13px/0.85)] font-bold whitespace-nowrap text-primary transition-colors hover:bg-brand-100"
            >
              <Crosshair className="size-[calc(1rem/0.85)] shrink-0" aria-hidden="true" />
              <span>지도에서 선택</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={locate}
              disabled={locating}
              className="flex h-[calc(2.5rem/0.85)] items-center justify-center gap-1 rounded-full border border-brand-200 bg-primary-soft px-3 text-[calc(13px/0.85)] font-bold whitespace-nowrap text-primary transition-colors hover:bg-brand-100 disabled:cursor-wait disabled:opacity-60"
            >
              {locating ? (
                <MascotSpinner motion="tilt" />
              ) : (
                <LocateFixed className="size-[calc(1rem/0.85)] shrink-0" aria-hidden="true" />
              )}
              <span>{locating ? "찾는 중…" : "현재 위치"}</span>
            </button>
          )}
        </div>
        {!mapPick && error}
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
                    finishSearch(area.dongCode, pickedLabel.current ?? area.name);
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
                    finishSearch(
                      location.neighborhood.dongCode,
                      pickedLabel.current ?? location.label ?? location.neighborhood.name,
                    );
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

/** 둘러보기가 진행 중인지. `<html>` 의 표시(DEMO_ATTRIBUTE)가 바뀌면 다시 그린다 */
function subscribeDemo(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: [DEMO_ATTRIBUTE] });
  return () => observer.disconnect();
}
function useDemoRunning(): boolean {
  return useSyncExternalStore(
    subscribeDemo,
    () => isDemoRunning(),
    () => false,
  );
}

type SummaryItem = { id: StepId; icon: typeof MapPin; term: string; value: string | null };

/**
 * 하단 창을 접었을 때의 요약 바 (SCRUM-382). 펼친 창 단계 탭 아래 요약 줄과 같은 아이콘·라벨·값을 쓴다.
 * 칸마다 버튼이라 누르면 창이 펼쳐지며 그 단계 탭이 열린다. 아이콘은 펼친 창 요약 줄과 같은 회갈색(ink-400)으로 둔다.
 * compact: 분석 후 `결과 보기` 버튼과 한 줄에 두느라 아이콘·글자·여백을 줄인다
 */
function CollapsedSummaryBar({
  items,
  compact,
  onOpen,
}: {
  items: readonly SummaryItem[];
  compact: boolean;
  onOpen: (id: StepId) => void;
}) {
  return (
    <div
      role="group"
      aria-label="고른 조건"
      className="flex h-14 min-w-0 flex-1 items-stretch overflow-hidden rounded-2xl border border-line bg-card shadow-soft"
    >
      {items.map(({ id, icon: Icon, term, value }, index) => (
        <Fragment key={id}>
          {index > 0 && <span aria-hidden="true" className="my-3.5 w-px shrink-0 bg-line" />}
          <button
            type="button"
            onClick={() => onOpen(id)}
            aria-label={`${term}: ${value ?? "선택 전"}, ${CHIP_LABEL[id]} 열기`}
            className={cn(
              // 세 칸은 같은 너비로 둔다. 값이 길면 줄임표로 줄인다
              "flex min-w-0 flex-1 basis-0 items-center text-left transition-colors hover:bg-field",
              compact ? "gap-1 px-1.5" : "gap-1.5 px-2.5",
              compact && index === 0 && "pl-2",
            )}
          >
            <Icon
              className={cn("shrink-0", compact ? "size-[15px]" : "size-[18px]", "text-ink-400")}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1">
              <span className="block text-[11px] leading-tight text-ink-500">{term}</span>
              <span
                className={cn(
                  "block truncate leading-tight",
                  compact ? "text-[13px]" : "text-sm",
                  value ? "font-extrabold text-foreground" : "font-medium text-ink-400",
                )}
              >
                {value ?? "선택 전"}
              </span>
            </span>
          </button>
        </Fragment>
      ))}
    </div>
  );
}

/**
 * 상권 지도의 시작 선택 패널 (S01 역할). 지도를 가리지 않고 왼쪽 위에 늘 떠서 상권·업종·반경을 고르게 한다.
 * 고르는 동안에는 지도를 옮기지 않고 다음 항목으로 넘어가지도 않는다. 고른 값은 옵션에 그대로 표시한다.
 * 관심 상권까지 고르면 바꾸는 즉시 지도에 반영한다(`적용` 단계 없음, SCRUM-219). 처음 세 항목을 다 고르거나 `분석하기`를 누르면 접는다.
 * 접으면 제목 자리에 고른 조건을 보여 준다. 지도 위에 조건을 바꿀 다른 입구가 없어 닫지 않는다.
 */
/** 하단 시트(접고 펴는 아래 창)로 그릴지: 앱(웹뷰)이거나 좁은 화면 웹 */
function useSheetMode(): boolean {
  const appMode = useAppMode();
  const narrow = useNarrowScreen();
  return appMode || narrow;
}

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
  dongLocked = false,
}: EntryModalProps) {
  const [step, setStep] = useState<StepId | null>(null);
  // 마지막으로 연 단계. 앱에서 분석 결과 → `조건`으로 돌아오거나 접힌 창을 다시 펼칠 때 그 단계 옵션을 그대로 보여 준다
  const lastStepRef = useRef<StepId>("neighborhood");
  useEffect(() => {
    if (step !== null) lastStepRef.current = step;
  }, [step]);
  const appMode = useAppMode();
  // 하단 시트로 그린다: 앱(웹뷰)이거나 좁은 화면 웹 (아래 inApp 은 이 뜻이다)
  const inApp = useSheetMode();
  // 넓은 화면 웹: 네이버 지도처럼 왼쪽에 붙은 사이드 패널. 조건·분석하기를 늘 보여 주고 분석 결과를 그 아래에 이어 그린다.
  // 모양은 `side:` 변형이 맡고(첫 화면부터), 여기서는 동작만 바꾼다. collapsed 는 패널을 왼쪽으로 접었는지가 된다
  const sidePanel = useWideScreen() && !appMode;
  const panelId = useId();
  // null 이면 아직 사용자가 접거나 펼치지 않은 상태. 앱에서는 지도가 먼저 보이도록 접어서 시작한다 (SCRUM-238)
  const [collapsedState, setCollapsed] = useState<boolean | null>(null);
  const collapsed = collapsedState ?? inApp;
  const complete = isCompleteDraft(draft);
  // 웹: 다 고른 뒤 접으면 제목 자리에 고른 조건을 보여 준다 (앱은 접힌 창에 조건 칩을 따로 둔다)
  const showSummary = collapsed && complete && !sidePanel;

  // 처음 세 항목을 다 골랐을 때·분석하기·분석 창을 펼칠 때 화면이 접는다
  const [seenCollapseKey, setSeenCollapseKey] = useState(collapseKey);
  if (seenCollapseKey !== collapseKey) {
    setSeenCollapseKey(collapseKey);
    setStep(null);
    // 사이드 패널은 사용자가 접기 탭을 눌렀을 때만 접는다
    if (!sidePanel) setCollapsed(true);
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
  // 하단 시트를 펼친 조건 화면에는 세 단계 중 하나가 늘 열려 있게 한다 (빈 안내 화면을 두지 않는다)
  if (inApp && !collapsed && pane === "conditions" && step === null) setStep("neighborhood");

  // 접힌 하단 창의 '끌어 올리기' 힌트 (SCRUM-382). 새로고침하거나 초기화해 조건 패널이 새로 그려질 때마다 다시 재생한다.
  // 이번에 펼쳐 봤으면 그 패널에서는 더 재생하지 않는다 (기기에 남기지 않는다)
  const [hintDismissed, setHintDismissed] = useState(false);
  const demoRunning = useDemoRunning();
  const playHint = shouldPlaySheetHint({
    sheet: inApp,
    collapsed,
    hasResults,
    seen: hintDismissed,
    demo: demoRunning,
  });
  // 지도 홈에 들어온 뒤 정해진 때(SHEET_HINT_TIMES_MS)마다 한 번씩 짧게 움직인다. 움직임이 끝나면 표시를 지워 다음 회차를 새로 재생한다
  const [hintOn, setHintOn] = useState(false);
  // 로딩·약관 동의 같은 다른 창이 모두 내려가 지도만 남으면 1초 뒤 시작한다 (SCRUM-407).
  // 두 번째 회차 때 다른 창이 떠 있으면 내려갈 때까지 기다린다
  useEffect(() => {
    if (!playHint) return;
    const cancels: Array<() => void> = [];
    const play = (index: number) => {
      const at = SHEET_HINT_TIMES_MS[index];
      if (at === undefined) return;
      const fire = () => {
        setHintOn(true);
        play(index + 1);
      };
      const timer = window.setTimeout(
        () => {
          if (isScreenBusy()) cancels.push(whenScreenQuiet(fire, isScreenBusy, QUIET_TICKS_SHORT));
          else fire();
        },
        at - (SHEET_HINT_TIMES_MS[index - 1] ?? 0),
      );
      cancels.push(() => window.clearTimeout(timer));
    };
    cancels.push(whenScreenQuiet(() => play(0), isScreenBusy, QUIET_TICKS_SHORT));
    return () => cancels.forEach((cancel) => cancel());
  }, [playHint]);
  function dismissHint() {
    setHintDismissed(true);
  }

  /** 앱: 접힌 창을 펼친다. 조건 화면으로 펼칠 때는 마지막으로 연 단계(처음이면 관심 상권)의 옵션을 바로 보여 준다 */
  function expandSheet() {
    dismissHint();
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
      else if (complete && !sidePanel) setCollapsed(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [complete, picking, onPickingChange, sidePanel]);

  const values: Record<StepId, string | null> = {
    neighborhood: draft.neighborhood ? areaLabel(draft.neighborhood) : null,
    category: categoriesLabel(draft.categories),
    radius: areaValue(draft),
  };
  // 하단 시트 탭 아래 요약 줄: 위치(구·동)·분석 범위(반경 거리·행정동)·업종
  const summaryItems: { id: StepId; icon: typeof MapPin; term: string; value: string | null }[] = [
    {
      id: "neighborhood",
      icon: MapPin,
      term: "위치",
      value: draft.neighborhood ? `${draft.neighborhood.gu.replace(/구$/, "")} ${draft.neighborhood.shortName}` : null,
    },
    {
      id: "radius",
      icon: draft.areaBasis === "dong" ? Building2 : CircleDashed,
      term: draft.areaBasis === "dong" ? "행정동" : "반경",
      value: draft.areaBasis === "dong" ? (draft.neighborhood ? "동 전체" : null) : radiusLabel(draft.radiusM),
    },
    { id: "category", icon: UtensilsCrossed, term: "업종", value: categoriesLabel(draft.categories) },
  ];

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
    // 하단 시트: 펼친 창에는 늘 한 단계가 열려 있다. 열린 탭을 다시 눌러도 닫지 않는다
    if (inApp && step === id) return;
    setStep(step === id ? null : id);
  }

  function analyze() {
    onPickingChange(false);
    onAnalyze();
  }

  // 분석한 뒤에는 조건을 바꾸면 결과가 바로 바뀌므로 `분석하기`를 다시 누를 일이 없다.
  // 그때 버튼은 결과로 데려가는 일을 한다: 사이드 패널은 아래 결과로 스크롤, 하단 시트는 결과 화면으로 넘긴다
  const slotEl = useRef<HTMLElement | null>(null);
  // 사이드 패널 스크롤 영역과, 위에 붙은 단계 제목 수(0~3). 붙은 제목은 차례로 쌓이므로 개수만 알면 된다
  const sideScrollRef = useRef<HTMLDivElement | null>(null);
  const [stuckCount, setStuckCount] = useState(0);
  useEffect(() => {
    const scroller = sideScrollRef.current;
    if (!sidePanel || !scroller) return;
    let frame: number | null = null;
    const measure = () => {
      frame = null;
      const top = scroller.getBoundingClientRect().top;
      let count = 0;
      scroller.querySelectorAll<HTMLElement>("[data-side-heading]").forEach((h, i) => {
        // 제목 바로 아래 내용이 제목 자리 위로 올라갔으면 그 제목은 위에 붙어 있다
        const next = h.nextElementSibling?.getBoundingClientRect().top ?? Infinity;
        if (scroller.scrollTop > 0 && next - top < (i + 1) * SIDE_HEADING_H + 8) count = i + 1;
      });
      setStuckCount(count);
    };
    const onScroll = () => {
      if (frame === null) frame = requestAnimationFrame(measure);
    };
    measure();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [sidePanel]);

  /** 단계 제목을 누르면 그 단계 내용이 제목들 바로 아래에 오도록 패널만 부드럽게 스크롤한다 */
  function jumpToStep(index: number, heading: HTMLElement) {
    const scroller = sideScrollRef.current;
    const next = heading.nextElementSibling;
    if (!scroller || !next) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const offset = next.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    const top = Math.max(0, scroller.scrollTop + offset - (index + 1) * SIDE_HEADING_H - 8);
    scroller.scrollTo({ top, behavior: reduce ? "auto" : "smooth" });
  }
  const setSlot = useCallback(
    (element: HTMLElement | null) => {
      slotEl.current = element;
      resultSlotRef?.(element);
    },
    [resultSlotRef],
  );
  const analyzeLabel = hasResults ? (sidePanel ? "결과로 이동" : "결과 보기") : "분석하기";
  /** 사이드 패널: 분석 결과가 패널 맨 위에 오도록 패널 안 스크롤 영역만 움직인다 (scrollIntoView 는 바깥 상자·문서까지 함께 스크롤한다) */
  function scrollToResults() {
    const slot = slotEl.current;
    const scroller = slot?.parentElement;
    if (!slot || !scroller) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // 위에 쌓여 붙는 단계 제목 3줄 아래에서 결과가 시작되게 한다
    const top =
      scroller.scrollTop +
      slot.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      STEPS.length * SIDE_HEADING_H;
    scroller.scrollTo({ top, behavior: reduce ? "auto" : "smooth" });
  }

  // 사이드 패널에서 처음 `분석하기`를 누르면 결과가 그려진 다음 프레임에 결과로 스크롤한다
  const [scrollPending, setScrollPending] = useState(false);
  useEffect(() => {
    if (!scrollPending || !hasResults) return;
    const frame = requestAnimationFrame(() => {
      setScrollPending(false);
      scrollToResults();
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollPending, hasResults]);

  function analyzeOrShow() {
    if (sidePanel && hasResults) {
      scrollToResults();
      return;
    }
    if (sidePanel && complete) setScrollPending(true);
    analyze();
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
        aria-label="상권 · 범위 · 업종 선택"
        id={panelId}
        data-coach="explore-panel"
        data-entry-open={appOpen || undefined}
        // 사이드 패널을 접으면 화면 밖으로 밀려나므로 누르거나 읽히지 않게 한다
        inert={(sidePanel && collapsed) || undefined}
        // 지도 위 범례(왼쪽 위)가 패널을 따라 움직이는 데 쓴다 (SCRUM-360)
        data-side-collapsed={(sidePanel && collapsed) || undefined}
        // 앱: 분석 결과가 화면 위쪽까지 펼쳐졌다. 현위치 버튼을 숨기는 데 쓴다
        data-entry-full={(showResults && appOpen) || undefined}
        // 앱: 접힌 창이 살짝 올라왔다 착지하며 끌어 올릴 수 있다고 알려 준다. 움직임은 globals.css 가 맡는다 (SCRUM-382)
        data-sheet-hint={(playHint && hintOn) || undefined}
        onAnimationEnd={(e) => {
          if (e.animationName === "sheet-hint") setHintOn(false);
        }}
        className={cn(
          "absolute top-3 right-3 left-3 z-30 flex max-h-[calc(100%-24px)] flex-col overflow-hidden rounded-[22px] border border-line-warm bg-white/95 shadow-lifted backdrop-blur-md md:right-auto md:w-[340px]",
          // 넓은 화면 웹: 지도 왼쪽 위아래로 꽉 붙은 사이드 패널(폭 약 28%, 340~400px). 접으면 왼쪽 화면 밖으로 미끄러진다
          // overflow-clip: 바깥 상자는 스크롤되지 않게 막는다. hidden 이면 포커스·scrollIntoView 때 몰래 스크롤돼 제목이 밀려 올라가고 아래가 빈다
          "side:overflow-clip side:top-0 side:bottom-0 side:left-0 side:w-[clamp(340px,28%,400px)] side:max-h-none side:rounded-none side:border-y-0 side:border-l-0 side:bg-white side:shadow-float side:backdrop-blur-none",
          "side:transition-transform side:duration-300 side:ease-out motion-reduce:transition-none",
          sidePanel && collapsed && "side:-translate-x-full side:shadow-none",
          // 앱: 네이버 지도처럼 화면 아래 좌우·바닥에 꽉 붙은 창 (SCRUM-238 비교안). 떠 있는 하단 탭바가 이 창 위에 겹쳐 뜬다.
          // 탭바가 가리는 만큼(탭바 높이 + 바닥 여백) 안쪽 아래를 비우고, 펼치면 같은 자리에서 위로만 늘어난다.
          // 펼친 창은 탭바 위로 화면의 60%까지만 차지해 지도가 보이게 하고, 넘치는 내용은 창 안에서 스크롤한다
          // 앱: 창은 안쪽 조건 칩·분석 결과 카드와 같은 흰 바탕(불투명)으로 두어 색이 어긋나지 않게 한다.
          // 위에 뜬 탭바와는 테두리·진한 그림자로 구분한다. 흐림(backdrop-blur)은 안드로이드 웹뷰를 느리게 해 쓰지 않는다
          "sheet:border-border sheet:bg-white sheet:backdrop-blur-none",
          "sheet:top-auto sheet:right-0 sheet:bottom-0 sheet:left-0 sheet:border-x-0 sheet:border-b-0 sheet:shadow-float",
          // 앱만: 떠 있는 하단 탭바가 가리는 만큼 아래를 비운다 (좁은 웹은 탭바가 지도 아래에 따로 있다)
          "app:pb-[calc(var(--tabbar-h)+var(--tabbar-bottom)+0.25rem)]",
          // 분석 결과는 한 화면에 다 보이도록 위쪽 메뉴·홈 버튼 아래까지 늘린다
          showResults && !collapsed
            ? appMode
              ? "app:max-h-[calc(100%-var(--edge)*2-var(--ctrl-h)-var(--safe-top))]"
              : "sheet:max-h-[calc(100%-0.75rem)]"
            : appMode
              ? "app:max-h-[calc(60%+var(--tabbar-space))]"
              : "sheet:max-h-[65%]",
          "sheet:rounded-t-card sheet:rounded-b-none",
          // 앱: 창을 자기 층(will-change)에 따로 둔다. 지도 위에 뜬 다른 요소(탭바 등)와 한 층으로 묶이면
          // 지도가 움직일 때마다 그 층이 다시 그려지며 창(분석하기 줄 포함)이 깜빡인다
          "sheet:will-change-transform",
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
            <span
              aria-hidden="true"
              data-sheet-grabber=""
              className={cn("w-10 rounded-full bg-line-strong", collapsed ? "h-[5px]" : "h-1")}
            />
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
                {values.neighborhood ?? "관심 상권"} · {values.radius} · {values.category}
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
              // 위: 단계 탭(이름만). 아래: 어느 탭에서든 보이는 고른 조건 요약(위치·분석 범위·업종)
              <div data-sheet-drag="" className="shrink-0 touch-none space-y-2 px-3 pt-1 pb-1">
                <h2 className="sr-only">상권 · 범위 · 업종 선택</h2>
                <div className="flex gap-1 rounded-full bg-field p-1">
                  {STEPS.map((e) => {
                    const active = step === e.id;
                    return (
                      <button
                        type="button"
                        aria-expanded={active}
                        aria-controls={`entry-options-${e.id}`}
                        onClick={() => toggleStep(e.id)}
                        className={cn(
                          "h-9 min-w-0 flex-1 truncate rounded-full text-[13px] font-bold transition-colors duration-200",
                          active ? "bg-card text-primary shadow-sm" : "text-ink-500 hover:text-foreground",
                        )}
                        key={e.id}
                      >
                        {CHIP_LABEL[e.id]}
                      </button>
                    );
                  })}
                </div>
                <dl
                  aria-label="고른 조건"
                  className="grid grid-cols-3 divide-x divide-border rounded-2xl border border-border bg-card py-1.5"
                >
                  {summaryItems.map(({ id, icon: Icon, term, value }) => (
                    <div key={id} className="flex min-w-0 items-center gap-1.5 px-2.5">
                      <Icon
                        className={cn("size-4 shrink-0", step === id ? "text-primary" : "text-ink-400")}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <dt className="text-[10px] leading-tight text-ink-500">{term}</dt>
                        <dd
                          className={cn(
                            "truncate text-[13px] leading-tight font-bold",
                            value ? "text-foreground" : "font-medium text-ink-400",
                          )}
                        >
                          {value ?? "선택 전"}
                        </dd>
                      </div>
                    </div>
                  ))}
                </dl>
              </div>
            ) : inApp && collapsed ? (
              // 앱: 접힌 창은 제목 줄 + 요약 바(위치·반경·업종). 분석 후에는 요약 바 옆에 `결과 보기`를 둔다 (SCRUM-382)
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
                    <span className="truncate text-[17px] font-extrabold text-foreground">
                      {hasResults ? "분석 결과 보기" : "어디서 시작할까요?"}
                    </span>
                  </button>
                </h2>
                {/* 분석 전에는 요약 바만 둔다(분석하기는 펼친 창에 있다). 둘러보기 중에는 안내가 가리키는 분석하기를 남긴다 */}
                <div className="flex items-center gap-1.5">
                  <CollapsedSummaryBar
                    items={summaryItems}
                    compact={hasResults || demoRunning}
                    onOpen={(id) => {
                      dismissHint();
                      onExpand?.();
                      setPane("conditions");
                      setBack(false);
                      setStep(id);
                      setCollapsed(false);
                    }}
                  />
                  {(hasResults || demoRunning) && (
                    <button
                      type="button"
                      onClick={analyzeOrShow}
                      disabled={!complete}
                      data-coach="explore-analyze"
                      className="h-14 shrink-0 rounded-2xl bg-primary px-3.5 text-sm font-extrabold whitespace-nowrap text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-line-strong disabled:text-ink-400"
                    >
                      {analyzeLabel}
                    </button>
                  )}
                </div>
              </div>
            ) : sidePanel ? (
              // 사이드 패널은 단계 제목(1. 관심 상권 …)이 바로 보이므로 큰 제목 줄을 두지 않는다 (읽어 주기용 제목만)
              <h2 className="sr-only">어디서 시작할까요? 상권 · 범위 · 업종 선택</h2>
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
                    "sheet:h-ctrl sheet:min-h-0 sheet:py-0",
                  )}
                >
                  {showSummary ? (
                    <span className="flex min-w-0 items-center gap-2">
                      <MapPin className="size-4 shrink-0 text-brand" aria-hidden="true" />
                      <span className="truncate text-base font-extrabold text-foreground sheet:text-sm">
                        {values.neighborhood ?? "관심 상권 선택"} · {values.radius} · {values.category}
                      </span>
                    </span>
                  ) : (
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Mascot mood="thinking" className="size-9 sheet:size-7" />
                      <span className="min-w-0">
                        <span className="block text-xs text-ink-500 sheet:hidden">상권 · 범위 · 업종</span>
                        <span className="block text-base leading-snug font-extrabold text-foreground sheet:text-sm">
                          어디서 시작할까요?
                        </span>
                      </span>
                    </span>
                  )}
                  <span className="inline-flex shrink-0 items-center gap-1 text-sm font-bold text-ink-500 sheet:text-[13px]">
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

            {(!collapsed || sidePanel) && (
              <div
                ref={sideScrollRef}
                className={cn(
                  "flex flex-col min-h-0",
                  // 사이드 패널: 조건·분석하기·분석 결과가 한 줄로 이어지고 패널 전체가 스크롤된다
                  "side:flex-1 side:overflow-y-auto",
                  // 앱: 펼친 내용은 같은 비율로 줄이고, 제목 줄 아래로 늘어나듯 보여 준다
                  SHEET_ZOOM,
                  "sheet:motion-safe:animate-in sheet:motion-safe:fade-in sheet:motion-safe:slide-in-from-bottom-2 sheet:motion-safe:duration-200",
                )}
              >
                <div className="grid grid-cols-3 gap-2 px-4 side:hidden sheet:hidden">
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
                업종·반경은 그 높이를 채우도록 늘린다. 넘치면 안에서 스크롤.
                넓은 화면 사이드 패널은 세로 공간이 넉넉하므로 세 단계를 번호와 함께 모두 펼쳐 둔다 */}
                <div className="min-h-0 overflow-y-auto px-4 pt-3 side:contents side:*:contents side:*:*:mx-4 side:*:*:shrink-0 sheet:grid sheet:pt-1.5">
                  {(step === "neighborhood" || inApp || sidePanel) && (
                    <div
                      id="entry-options-neighborhood"
                      {...stepLayer("neighborhood")}
                      className={cn(STEP_MOTION, stepLayer("neighborhood").className)}
                    >
                      {sidePanel && (
                        <SideStepHeading
                          index={0}
                          value={values.neighborhood}
                          stuck={stuckCount > 0}
                          lastStuck={stuckCount === 1}
                          onJump={jumpToStep}
                        />
                      )}
                      <AreaSearchStep
                        selected={draft.neighborhood}
                        onSelect={(area) => pick({ neighborhood: area, pin: INITIAL_PIN }, "neighborhood")}
                        onLocate={onLocate}
                        picking={picking}
                        onPickingChange={onPickingChange}
                      />
                    </div>
                  )}
                  {(step === "radius" || inApp || sidePanel) && (
                    <div
                      id="entry-options-radius"
                      {...stepLayer("radius")}
                      className={cn(
                        "sheet:flex sheet:flex-col sheet:gap-2",
                        STEP_MOTION,
                        stepLayer("radius").className,
                      )}
                    >
                      {sidePanel && (
                        <SideStepHeading
                          index={1}
                          value={values.radius}
                          stuck={stuckCount > 1}
                          lastStuck={stuckCount === 2}
                          onJump={jumpToStep}
                        />
                      )}
                      {/* 먼저 기준(반경·행정동)을 고르고, 그 아래에서 반경 거리나 행정동을 확인한다 */}
                      <p className="mb-2 text-xs text-ink-500 sheet:mb-0">
                        반경과 행정동은 기준이 달라 탭으로 나눠 보여 줘요
                      </p>
                      <div
                        role="radiogroup"
                        aria-label="분석 기준"
                        className="relative mb-3 grid shrink-0 grid-cols-2 gap-1 rounded-2xl bg-secondary p-1 sheet:mb-0 sheet:rounded-full"
                      >
                        {/* 선택 표시는 크기를 늘리거나 튕기지 않고 옆으로 밀리기만 한다 */}
                        <span
                          aria-hidden="true"
                          className={cn(
                            "pointer-events-none absolute inset-y-1 left-1 w-[calc((100%-0.75rem)/2)] rounded-xl bg-card shadow-sm sheet:rounded-full",
                            "transition-transform duration-200 ease-out motion-reduce:transition-none",
                            draft.areaBasis === "dong" && "translate-x-[calc(100%+0.25rem)]",
                          )}
                        />
                        {AREA_BASES.map((e) => {
                          const on = draft.areaBasis === e.id;
                          return (
                            <button
                              type="button"
                              role="radio"
                              aria-checked={on}
                              key={e.id}
                              onClick={() => pick({ areaBasis: e.id }, "radius")}
                              className={cn(
                                "relative min-h-10 rounded-xl text-sm font-bold transition-colors duration-200 side:min-h-8",
                                APP_PILL_H,
                                APP_PILL_TEXT,
                                on ? "text-primary" : "text-ink-500 hover:text-foreground",
                              )}
                            >
                              <span className="inline-flex items-center justify-center gap-1">
                                {e.label}
                                {e.id === "dong" && dongLocked && (
                                  <Lock className="size-3.5 opacity-70" aria-label="로그인 필요" />
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      {draft.areaBasis === "radius" ? (
                        <div
                          key="radius"
                          className="space-y-2 sheet:flex sheet:flex-1 sheet:flex-col sheet:gap-2 sheet:space-y-0 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300"
                        >
                          <p className="text-xs text-ink-500">관심 상권 핀을 중심으로 이 거리 안의 매장을 봐요.</p>
                          {/* 한 줄 4칸. 하단 시트는 업종 칩과 같은 낮은 알약형으로 둔다 */}
                          <div className="grid grid-cols-4 gap-2 sheet:gap-1.5">
                            {RADIUS_OPTIONS.map((e) => {
                              const on = draft.radiusM === e.value;
                              return (
                                <button
                                  type="button"
                                  aria-pressed={on}
                                  onClick={() => pick({ radiusM: e.value }, "radius")}
                                  className={cn(
                                    CHIP,
                                    CATEGORY_CHIP_FILL,
                                    "px-0 tabular-nums",
                                    on ? cn(CHIP_ON, CATEGORY_CHIP_ON_SHEET) : cn(CHIP_OFF, CATEGORY_CHIP_OFF_SHEET),
                                  )}
                                  key={e.value}
                                >
                                  {e.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        <div
                          key="dong"
                          className="space-y-2 sheet:flex sheet:flex-1 sheet:flex-col sheet:gap-2 sheet:space-y-0 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300"
                        >
                          <p className="text-xs text-ink-500">관심 상권이 속한 행정동 안의 매장과 집계를 봐요.</p>
                          {draft.neighborhood ? (
                            <div className="flex items-center gap-3 rounded-2xl border border-primary bg-primary-soft px-4 py-3 side:gap-2 side:py-2 sheet:flex-1">
                              <MapPin className="size-5 shrink-0 text-primary" aria-hidden="true" />
                              <span className="min-w-0">
                                <span className="block text-base font-extrabold text-primary sheet:text-[calc(15px/0.85)]">
                                  {draft.neighborhood.shortName} 전체
                                </span>
                                <span className="block truncate text-xs text-ink-600 sheet:text-[calc(12px/0.85)]">
                                  {draft.neighborhood.gu} {draft.neighborhood.shortName} 경계 안
                                </span>
                              </span>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setStep("neighborhood")}
                              className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-line-strong bg-card px-4 py-3 text-sm font-bold text-ink-500 transition-colors hover:border-brand-300 hover:text-primary sheet:flex-1"
                            >
                              <MapPin className="size-4" aria-hidden="true" />
                              관심 상권을 먼저 골라 주세요
                            </button>
                          )}
                          {dongLocked && (
                            // 로그인 전: 행정동 기준을 골라도 매장 수는 보이지만 상권 지표는 잠겨 있다고 미리 알린다
                            <p className="flex items-start gap-1.5 rounded-xl bg-secondary px-3 py-2 text-xs text-ink-600 sheet:text-[calc(12px/0.85)]">
                              <Lock className="mt-0.5 size-3.5 shrink-0 text-ink-400" aria-hidden="true" />
                              유동인구·추정매출·개업·폐업률은 로그인하면 볼 수 있어요. 동 안 매장 수는 지금도 볼 수
                              있어요.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {(step === "category" || inApp || sidePanel) && (
                    <div
                      id="entry-options-category"
                      {...stepLayer("category")}
                      className={cn(
                        "space-y-2 sheet:flex sheet:flex-col sheet:gap-2 sheet:space-y-0",
                        STEP_MOTION,
                        stepLayer("category").className,
                      )}
                    >
                      {sidePanel && (
                        <SideStepHeading
                          index={2}
                          value={values.category}
                          stuck={stuckCount > 2}
                          lastStuck={stuckCount === 3}
                          onJump={jumpToStep}
                        />
                      )}
                      <p className="text-xs text-ink-500">
                        여러 개 고를 수 있어요. 고르지 않으면 외식 9종 전체를 봐요.
                      </p>
                      {/* 하단 시트: 4칸 격자에 낮은 알약형 칩. 높이를 늘려 채우지 않는다 */}
                      <div className="flex flex-wrap gap-2 sheet:grid sheet:grid-cols-4 sheet:gap-1.5">
                        <button
                          type="button"
                          aria-pressed={draft.categories.length === 0}
                          onClick={() => pick({ categories: [] }, "category")}
                          className={cn(
                            CHIP,
                            CATEGORY_CHIP_FILL,
                            draft.categories.length === 0
                              ? cn(CHIP_ON, CATEGORY_CHIP_ON_SHEET)
                              : cn(CHIP_OFF, CATEGORY_CHIP_OFF_SHEET),
                          )}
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
                              className={cn(
                                CHIP,
                                CATEGORY_CHIP_FILL,
                                s ? cn(CHIP_ON, CATEGORY_CHIP_ON_SHEET) : cn(CHIP_OFF, CATEGORY_CHIP_OFF_SHEET),
                              )}
                              key={e.id}
                            >
                              {e.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="p-4 space-y-2 side:pt-3 side:pb-3 sheet:pt-2 sheet:pb-2.5">
                  <div className="flex gap-2">
                    {/* 앱: 초기화는 분석하기 왼쪽에 같은 굵기의 아이콘 버튼으로 둔다 */}
                    {appOpen && onReset && (
                      <button
                        type="button"
                        onClick={onReset}
                        aria-label="초기화"
                        title="초기화"
                        className="inline-flex size-[calc(2rem/0.85)] shrink-0 items-center justify-center rounded-full border border-border bg-card text-ink-500 transition-colors sheet:border-line-strong sheet:bg-field hover:border-brand-300 hover:text-primary"
                      >
                        <RotateCcw className="size-5" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={analyzeOrShow}
                      disabled={!complete}
                      data-coach="explore-analyze"
                      className="flex min-h-12 w-full min-w-0 flex-1 side:min-h-11 sheet:h-[calc(2rem/0.85)] sheet:min-h-0 sheet:rounded-full sheet:text-[calc(14px/0.85)] items-center justify-center rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-line-strong disabled:text-ink-400"
                    >
                      {analyzeLabel}
                    </button>
                  </div>
                  {!applied ? (
                    <p className="text-center text-xs text-ink-400 sheet:hidden">
                      관심 상권을 고르면 바로 지도에 보여 드려요
                    </p>
                  ) : (
                    hasResults && (
                      <p className="text-center text-xs text-ink-400 sheet:hidden">
                        조건을 바꾸면 결과에 바로 반영돼요
                      </p>
                    )
                  )}
                </div>
                {/* 사이드 패널: 분석하기 아래에 상권 요약을 이어 그린다 (지도 화면이 이 자리에 그린다) */}
                {sidePanel && <div ref={setSlot} className="shrink-0 scroll-mt-2" />}
              </div>
            )}
          </div>
        )}
      </section>
      {sidePanel && (
        // 넓은 화면 웹: 네이버 지도처럼 패널 오른쪽 모서리에 붙은 접기·펼치기 탭.
        // 패널과 같은 폭의 레일 오른쪽 끝에 붙이고 레일을 패널과 같은 transform 으로 옮겨, 접고 펼 때 패널과 함께 움직인다.
        // (left 를 clamp() 값과 0 사이로 바꾸면 브라우저가 중간값을 못 그려 탭만 먼저 순간이동한다). 움직임 클래스는 패널과 똑같이 둔다
        <div
          className={cn(
            "pointer-events-none absolute inset-y-0 left-0 z-30 hidden w-[clamp(340px,28%,400px)] side:block side:transition-transform side:duration-300 side:ease-out motion-reduce:transition-none",
            collapsed && "side:-translate-x-full",
          )}
        >
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            aria-expanded={!collapsed}
            aria-controls={panelId}
            aria-label={collapsed ? "조건 패널 펼치기" : "조건 패널 접기"}
            className="pointer-events-auto absolute top-1/2 left-full flex h-14 w-6 -translate-y-1/2 items-center justify-center rounded-r-lg border border-l-0 border-line-warm bg-white text-ink-500 shadow-md transition-colors hover:text-primary"
          >
            {collapsed ? (
              <ChevronRight className="size-4" aria-hidden="true" />
            ) : (
              <ChevronLeft className="size-4" aria-hidden="true" />
            )}
          </button>
        </div>
      )}
    </>
  );
}
