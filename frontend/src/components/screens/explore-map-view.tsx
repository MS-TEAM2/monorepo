"use client";

import {
  Calculator,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FileText,
  Info,
  List,
  LocateFixed,
  Lock,
  LogIn,
  MousePointer2,
  Pointer,
  RotateCcw,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useTabState } from "@/lib/tab-state";
import { createPortal } from "react-dom";
import { motion } from "motion/react";

import { useAppMode } from "@/hooks/use-app-mode";
import { StoreInfoDialog } from "@/components/explore/store-info-dialog";
import { NaverMapLayer, type FlyTo, type MapArea, type MyLocation } from "@/components/screens/naver-map-layer";
import { MascotLoader, MascotSpinner } from "@/components/mascot";
import { Skeleton } from "@/components/ui/skeleton";
import { CATEGORIES, MAP_SCALE, MAP_SIZE } from "@/lib/mock/startup/data";
import type { Category, Neighborhood, Point, RadiusM, Store as StoreItem } from "@/lib/mock/startup/types";
import type { MapLayers } from "@/lib/entry-draft";
import { isInsideBoundary, type DongBoundary } from "@/lib/dong-boundary";
import { peekDongCodeAt, prefetchDongBoundaryAt } from "@/lib/dong-at-point";
import { useDongBoundary, type DongBoundaryState } from "@/lib/use-dong-boundary";
import { NO_DATA } from "@/lib/area-summary";
import { activeText, countText, numText } from "@/lib/explore-count-text";
import { toDongView } from "@/lib/map-area-data";
import { useMapAreaData } from "@/lib/use-map-area-data";
import { prefetchMapAreaAt } from "@/lib/map-area-prefetch";
import { useCategorySummaries } from "@/lib/use-category-summaries";
import {
  dongIndicatorRowsFrom,
  dongStoreRowsFrom,
  radiusRowsFrom,
  type CategoryCountsRow,
  type StoreCounts,
} from "@/lib/category-breakdown";
import { latLngToMapPoint, mapPointToLatLng } from "@/lib/mock/startup/geo";
import { cssToken, naverMapClientId } from "@/lib/naver-map";
import { pinCursor } from "@/lib/pin-cursor";
import { particleRo } from "@/lib/korean-particle";
import { goChoices, goConfirmTitle, initialPick, type GoAction } from "@/lib/go-confirm";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogIcon,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useNarrowScreen } from "@/hooks/use-wide-screen";
import { cn } from "@/lib/utils";
import { CLOSED_ICON, STORE_ICON_SM } from "@/lib/store-markers";
import {
  ALL_STORE_KINDS,
  filterStoresByKind,
  noStoreKindShown,
  toggleStoreKind,
  type StoreKind,
  type StoreKindFilter,
} from "@/lib/store-kind-filter";

/** 이만큼 누르고 있으면 길게 누르기로 본다. 그 사이 이만큼 움직이면 지도 끌기로 보고 취소한다 */
const LONG_PRESS_MS = 450;
/**
 * 행정동 탭의 길게 누르기 시간. 누르는 동안 그 지점의 동(A04)과 경계(A38)를 미리 받아
 * 링이 다 차는 순간 핀과 경계가 함께 옮겨 가게 한다. 두 요청이 운영에서 각각 0.4초 안팎이라 반경보다 길게 둔다
 */
const DONG_LONG_PRESS_MS = 800;
const LONG_PRESS_HINT_KEY = "ax:map-long-press-hint";
const hintListeners = new Set<() => void>();
function subscribeHint(listener: () => void) {
  hintListeners.add(listener);
  return () => void hintListeners.delete(listener);
}
function readHintSeen() {
  try {
    return window.localStorage.getItem(LONG_PRESS_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

const LONG_PRESS_SLOP_PX = 10;

const NO_CATEGORIES: Category[] = [];

const ALL_LAYERS: MapLayers = { pin: true, radius: true, stores: true, summary: true };
const NO_STORES: PlacedStore[] = [];
const NO_ACTIVE: ActiveStore[] = [];
/** 범례 토글 칩. 켜지면 마커 색 바탕, 꺼지면 색을 빼고 떠 있는 흰 버튼으로 둔다 */
const LEGEND_TOGGLE =
  "relative inline-flex cursor-pointer items-center rounded-full border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
/** 업종별 표에서 처음에 보여 줄 줄 수 */
const TABLE_PREVIEW_ROWS = 5;

/** 스켈레톤 반짝임. 요약 카드 바탕(secondary)에서도 보이게 선 색으로 칠하고, 동작 줄이기를 켜면 멈춘다 */
const PULSE = "animate-pulse bg-line-strong motion-reduce:animate-none";

/**
 * 값 글자 자리. 값이 오기 전(null)에는 글자 높이만 한 막대를 그려 칸 높이를 그대로 둔다 (SCRUM-351).
 * 제목(h2·p)·표 칸 안에도 들어가므로 div 인 Skeleton 대신 span 으로 같은 모양을 그린다. 낭독기에는 불러오는 중이라고 읽힌다
 */
function ValueSlot({ text, className }: { text: string | null; className?: string }) {
  if (text !== null) return <>{text}</>;
  return (
    <>
      <span className="sr-only">불러오는 중</span>
      <span aria-hidden="true" className={cn("inline-block h-[1em] w-10 rounded-md align-middle", PULSE, className)} />
    </>
  );
}

/** 행정동 상권 지표가 오기 전 모습. 유동인구 줄과 시간대 막대 6개 자리를 실제와 같은 크기로 그린다 (SCRUM-351) */
function DongIndicatorsSkeleton({ withRates }: { withRates: boolean }) {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">이 동네 집계를 불러오는 중이에요…</span>
      <div aria-hidden="true" className="space-y-3">
        <div className="flex h-5 items-center justify-between">
          <Skeleton className={cn(PULSE, "h-3.5 w-28 rounded-md")} />
          {withRates && <Skeleton className={cn(PULSE, "h-3.5 w-32 rounded-md")} />}
        </div>
        <div className="grid h-16 grid-cols-6 items-end gap-1.5 pt-1">
          {["06", "09", "12", "15", "18", "21"].map((slot) => (
            <div key={slot} className="flex h-full flex-col items-center justify-end">
              <Skeleton className={cn(PULSE, "h-10 w-full rounded-t rounded-b-none")} />
              <div className="mt-1 flex h-4 items-center">
                <Skeleton className={cn(PULSE, "h-3 w-5 rounded")} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
const manText = (man: number | null) => (man === null ? NO_DATA : `${man.toLocaleString("ko-KR")}만`);
const pctText = (pct: number | null) => (pct === null ? NO_DATA : `${pct}%`);

type Placed = {
  distM: number;
  inside: boolean;
};
type PlacedStore = StoreItem & Placed;
type ActiveStore = Extract<
  StoreItem,
  {
    status: "active";
  }
> &
  Placed;
type ExploreMapViewProps = {
  neighborhood: Neighborhood;
  category: Category;
  radiusM: RadiusM;
  pinCenter: Point;
  onMovePin: (point: Point) => void;
  /** 고른 조건을 모두 지우고 처음 선택 화면으로 돌아간다 */
  onReset: () => void;
  /** 지도에서 거르는 업종들 (빈 배열이면 9종 전체). 상권 요약의 행정동 집계는 이 중 1개씩 본다(A07) */
  categories?: Category[];
  /** 지도에서 골랐지만 아직 적용하지 않은 관심 상권 위치. 흐린 핀으로만 보여 준다 */
  draftPin?: Point | null;
  /** 무엇을 그릴지 (lib/entry-draft mapLayers). 생략하면 모두 그린다 */
  layers?: MapLayers;
  /** 지도를 누르면 onMovePin 을 부를지. 조건을 적용하기 전에는 지도에서 위치를 고를 때만 true */
  pinMovable?: boolean;
  /** 지도를 길게 누른 지점. 조건을 고르기 전에도 부른다 (specs/area-map R2) */
  onLongPress?: (point: Point) => void;
  /** 상권 요약에서 보고 있는 업종을 함께 넘긴다. 진단·계약서는 이 업종으로 채운다 */
  onGoDiagnose: (category: Category) => void;
  onGoContract: (category: Category) => void;
  /** 로그인 전에는 행정동 지표를 잠근다 (Notion 기획서 S03, specs/social-login R4) */
  dongLocked?: boolean;
  /** 잠긴 행정동 지표를 보려고 로그인하러 간다. 로그인 후 지금 선택값으로 돌아온다 */
  onLogin?: () => void;
  /** 앱: 하단 분석창의 결과 화면 자리. 있으면 상권 요약·매장 목록을 여기에 그린다 (SCRUM-238 비교안) */
  resultSlot?: HTMLElement | null;
  /** 바뀌면 접어 둔 상권 요약 창을 펼치고 다시 올라오게 한다. 분석하기를 누를 때마다 바뀐다 (SCRUM-213) */
  summaryKey?: number;
  /** 바뀌면 상권 요약 창을 접는다. 조건 패널을 펼칠 때마다 바뀐다 (SCRUM-219) */
  summaryFoldKey?: number;
  /** 사용자가 접힌 상권 요약 창을 펼쳤다. 화면은 조건 패널을 접는다 */
  onSummaryExpand?: () => void;
  /** 지도에서 관심 상권 위치를 고르는 중인지. 커서를 반경 중심 핀 모양으로 바꾼다 */
  picking?: boolean;
  /** 오른쪽 아래 GPS 버튼. 없으면 버튼을 그리지 않는다 */
  onLocate?: () => void;
  locating?: boolean;
  /** GPS 버튼으로 위치를 쓰지 못한 이유 */
  locateError?: string | null;
  onDismissLocateError?: () => void;
  /** 앱 GPS 버튼으로 찾은 현재 위치. 바뀌면 지도가 확대하며 그곳으로 옮겨 간다 */
  flyTo?: FlyTo | null;
  /** GPS 버튼으로 찾은 내 위치. 지도에 깜빡이는 파란 점으로 보여 준다 */
  myLocation?: MyLocation | null;
  /** 분석 기준. 시작 패널 3번 단계에서 고른다. 반경이면 원, 행정동이면 경계를 그리고 그 기준의 요약만 보여 준다 */
  area?: MapArea;
};

/** 행정동 탭 아래의 경계 안내: 받는 중·실패·출처(CC BY 4.0)와 기준일 */
function BoundaryNote({ state }: { state: DongBoundaryState }) {
  const { boundary, loading, error, retry } = state;
  if (boundary) {
    return (
      <p className="mt-2 text-[11px] leading-snug text-ink-500">
        경계 출처: {boundary.source} · 기준일 {boundary.version}
      </p>
    );
  }
  if (loading) {
    return (
      <p className="mt-2 flex items-center gap-1 text-[11px] text-ink-500" aria-live="polite">
        <MascotSpinner motion="tilt" className="size-3.5" />
        행정동 경계를 불러오는 중이에요…
      </p>
    );
  }
  if (error === "not_found") return null;
  return (
    <div className="mt-2 flex items-center justify-between gap-2" role="status">
      <p className="text-[11px] text-ink-500">경계를 불러오지 못했어요. 집계는 그대로 볼 수 있어요.</p>
      <button
        type="button"
        onClick={retry}
        className="min-h-11 shrink-0 rounded-full px-3 text-[11px] font-bold text-ink-600 hover:text-primary"
      >
        다시 시도
      </button>
    </div>
  );
}

/** 예시 그림 지도에 그릴 행정동 경계(목업 좌표의 SVG path) */
function boundaryPath(boundary: DongBoundary, origin: { lat: number; lng: number }): string {
  return boundary.polygons
    .flatMap((polygon) =>
      polygon.map(
        (ring) =>
          ring
            .map((point, index) => {
              const at = latLngToMapPoint(point, origin);
              return `${index === 0 ? "M" : "L"}${at.x.toFixed(1)} ${at.y.toFixed(1)}`;
            })
            .join(" ") + " Z",
      ),
    )
    .join(" ");
}

/** 예시 그림 지도의 그리는 순서. 뒤에 그릴수록 위에 보인다: 반경 밖 → 폐업 → 반경 안 영업 → 고른 매장 → 마우스를 올린 매장 */
function storeOrder(store: PlacedStore, selectedId: string | undefined, hoveredId: string | null): number {
  if (store.id === hoveredId) return 5;
  if (store.id === selectedId) return 4;
  if (!store.inside) return 0;
  return store.status === "closed_1y" ? 1 : 2;
}

/**
 * S02·S03 상권 지도와 상권 요약 화면 시안. 매장은 예시 데이터다.
 * 네이버지도 Client ID 가 있으면 네이버지도 위에 그리고, 없거나 불러오지 못하면 예시 그림 지도를 쓴다.
 */
export function ExploreMapView({
  neighborhood,
  radiusM,
  pinCenter,
  onMovePin,
  onReset,
  categories = NO_CATEGORIES,
  draftPin = null,
  layers = ALL_LAYERS,
  pinMovable = true,
  onLongPress,
  onGoDiagnose,
  onGoContract,
  dongLocked = false,
  onLogin,
  summaryKey = 0,
  summaryFoldKey = 0,
  onSummaryExpand,
  picking = false,
  onLocate,
  locating = false,
  locateError = null,
  onDismissLocateError,
  resultSlot = null,
  flyTo = null,
  myLocation = null,
  area = "radius",
}: ExploreMapViewProps) {
  const containerRef = useRef<SVGSVGElement>(null);
  const longPress = useRef<{ timer: number; x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  // 길게 누르기 안내: 한 번 닫거나 길게 눌러 써 보면 이 브라우저에서는 다시 띄우지 않는다
  const hintSeen = useSyncExternalStore(subscribeHint, readHintSeen, () => true);
  const dismissHint = () => {
    try {
      window.localStorage.setItem(LONG_PRESS_HINT_KEY, "1");
    } catch {
      // 저장하지 못하면 이번 화면이 다시 그려질 때까지만 닫아 둔다
    }
    hintListeners.forEach((listener) => listener());
  };
  const cancelLongPress = () => {
    if (longPress.current) window.clearTimeout(longPress.current.timer);
    longPress.current = null;
  };
  useEffect(() => cancelLongPress, []);
  /** 화면 좌표를 예시 지도 좌표로 바꾼다. 가장자리 30px 안쪽으로 맞춘다 */
  const toMapPoint = (clientX: number, clientY: number): Point | null => {
    if (!containerRef.current) return null;
    const t = containerRef.current.getBoundingClientRect();
    const s = Math.max(t.width / MAP_SIZE.width, t.height / MAP_SIZE.height);
    const r = (t.width - MAP_SIZE.width * s) / 2;
    const a = (t.height - MAP_SIZE.height * s) / 2;
    const n = Math.min(MAP_SIZE.width - 30, Math.max(30, (clientX - t.left - r) / s));
    const l = Math.min(MAP_SIZE.height - 30, Math.max(30, (clientY - t.top - a) / s));
    return { x: Number(n.toFixed(1)), y: Number(l.toFixed(1)) };
  };
  const selectionKey = `${neighborhood.dongCode}-${categories.map((c) => c.id).join(",")}-${radiusM}`;
  // 분석 업종: 3단계에서 고른 업종(고르지 않았으면 9종 전체). 결과는 이 업종들의 합계로 보여 준다
  const summaryChoices = goChoices(categories, CATEGORIES);
  const allCategories = categories.length === 0;
  const singleCategory = summaryChoices.length === 1 ? (summaryChoices[0] ?? null) : null;
  // 진단·계약서는 업종 하나로만 간다. 누르면 확인 창에서 업종을 하나 고르고(하나뿐이면 그대로) 확인받는다
  const [confirmGo, setConfirmGo] = useState<{ action: GoAction; picked: Category | null } | null>(null);
  // picked 를 주면(업종별 표의 행) 그 업종을 골라 둔 채로 연다
  // 업종이 하나면 묻지 않고 바로 진단·계약서로 간다. 여러 개·전체면 확인 창에서 하나를 고른다
  const openConfirm = (action: GoAction, picked?: Category) => {
    const only = initialPick(categories);
    if (!picked && only) {
      if (action === "contract") onGoContract(only);
      else onGoDiagnose(only);
      return;
    }
    setConfirmGo({ action, picked: picked ?? null });
  };
  const categoriesTitle =
    categories.length === 0
      ? "전체 업종"
      : categories.length === 1
        ? (categories[0]?.label ?? "")
        : `${categories[0]?.label ?? ""} 외 ${categories.length - 1}`;
  // 지도·목록에서 고른 매장. 고르면 가운데 매장 정보 창이 뜬다 (영업·폐업 모두)
  const [selectedState, setSelectedState] = useState<{
    key: string;
    store: PlacedStore;
  } | null>(null);
  const selectedStore = selectedState?.key === selectionKey ? selectedState.store : null;
  const selectStore = (e: PlacedStore | null) =>
    setSelectedState(
      e
        ? {
            key: selectionKey,
            store: e,
          }
        : null,
    );
  // 범례 토글: 켜진 종류(영업·1년 내 폐업)의 매장만 지도에 그린다 (SCRUM-360)
  const [storeKinds, setStoreKinds] = useTabState<StoreKindFilter>("explore.storeKinds", ALL_STORE_KINDS);
  const toggleKind = (kind: StoreKind) => {
    // 끄는 종류의 매장 정보 창이 열려 있으면 지도에서 사라지므로 함께 닫는다
    if (storeKinds[kind] && selectedStore?.status === kind) selectStore(null);
    setStoreKinds((current) => toggleStoreKind(current, kind));
  };
  // 예시 그림 지도에서 마우스를 올린 매장 (맨 위로 그린다)
  const [hoveredStoreId, setHoveredStoreId] = useState<string | null>(null);
  const [listOpen, setListOpen] = useTabState("explore.listOpen", false);
  const [summaryOpen, setSummaryOpen] = useTabState("explore.summaryOpen", true);
  // 앱에서는 매장 목록을 분석 결과 창의 탭으로 보여 준다 (SCRUM-238)
  const appMode = useAppMode();
  // 하단 시트로 그린다: 앱(웹뷰)이거나 좁은 화면 웹. 분석 결과는 시트의 결과 화면(resultSlot)에 그린다
  const narrow = useNarrowScreen();
  const inApp = appMode || narrow;
  // 분석 기준(반경·행정동)은 시작 패널에서 고른다. 앱 분석창은 그 기준의 요약 · 매장 목록 두 탭만 둔다
  const [summaryView, setSummaryView] = useTabState<"summary" | "stores">("explore.summaryView", "summary");
  const [seenSummaryKey, setSeenSummaryKey] = useState(summaryKey);
  if (seenSummaryKey !== summaryKey) {
    setSeenSummaryKey(summaryKey);
    setSummaryOpen(true);
  }
  const [seenSummaryFoldKey, setSeenSummaryFoldKey] = useState(summaryFoldKey);
  if (seenSummaryFoldKey !== summaryFoldKey) {
    setSeenSummaryFoldKey(summaryFoldKey);
    setSummaryOpen(false);
  }
  const radiusPx = radiusM * MAP_SCALE;
  const clientId = naverMapClientId();
  const [naverFailed, setNaverFailed] = useState(false);
  const showNaver = clientId !== null && !naverFailed;
  // 고르는 중에만 만든다. 처음 그릴 때(서버 렌더링)는 picking 이 false 라 토큰을 읽지 않는다
  const pickCursor = picking ? pinCursor(cssToken("--brand"), cssToken("--card")) : null;
  const origin = useMemo(
    () => ({ lat: neighborhood.lat, lng: neighborhood.lng }),
    [neighborhood.lat, neighborhood.lng],
  );
  // 매장(A05)·요약(A07)은 API 에서 받는다 (SCRUM-294). 목업 모드에서는 API 클라이언트가 예시 응답을 준다
  const pinLatLng = useMemo(() => mapPointToLatLng(pinCenter, origin), [pinCenter, origin]);
  // 길게 누르는 동안 A04 로 미리 알아낸 동이 있으면 행정동 매장(A05)도 A07 을 기다리지 않고 그 동으로 바로 조회한다
  const earlyDongCode = peekDongCodeAt(pinLatLng.lat, pinLatLng.lng);
  const mapData = useMapAreaData({
    origin,
    pin: pinLatLng,
    radiusM,
    categoryIds: categories.map((c) => c.id),
    allCategoryIds: CATEGORIES.map((c) => c.id),
    area,
    fallbackDongCode: neighborhood.dongCode,
    earlyDongCode,
    enabled: layers.stores,
    // 개업 수는 A07 에서 온다. 분석하기를 누른 뒤에야 부르면 폐업(A05)보다 늦게 뜨므로 조건이 반영되면 미리 받는다.
    // 행정동 기준도 분석하기 전에 고를 수 있고, 매장(A05)을 그 동으로 조회하려면 A07 로 동을 먼저 알아야 한다
    summaryEnabled: layers.stores || layers.summary,
    authenticated: !dongLocked,
  });
  // 행정동 경계·이름은 핀이 놓인 동(A07 region)을 따른다. 매장(A05 dong_code)도 같은 동으로 조회하므로 경계와 매장이 어긋나지 않는다.
  // 요약을 받는 중이면 동을 아직 모른다(null). 이때 처음 고른 동으로 되돌리면 핀을 옮길 때 이전 동 경계가 잠깐 뜨므로
  // 지도는 직전 경계를 그대로 둔다. 요약이 없거나 실패했을 때만 화면이 알고 있는 예시 동을 쓴다
  // 길게 누르는 동안 A04 로 미리 알아낸 동이 있으면 A07 을 기다리지 않고 그 동을 쓴다
  const [, setPrefetchedAt] = useState(0);
  const regionDongCode =
    mapData.summary?.region.dong_code ?? earlyDongCode ?? (mapData.summaryLoading ? null : neighborhood.dongCode);
  // 경계는 A38 로 받는다(SCRUM-305). 받는 동안·받지 못했을 때는 경계 없이 반경 원과 집계를 그대로 보여 준다
  // 지도를 비운 동안(지도에서 선택)에는 직전 경계를 잊어, 새로 고른 뒤 이전 동 경계가 잠깐 뜨지 않게 한다
  const boundaryState = useDongBoundary(regionDongCode, { keepPrevious: layers.radius });
  const boundary = boundaryState.boundary;
  // 지도에는 새 경계를 받는 동안 직전 경계를 그대로 둔다(반경 원으로 되돌아가지 않게)
  const shownBoundary = boundaryState.shownBoundary;
  // 행정동 탭에서 다른 동으로 핀을 옮기면 새 경계가 올 때까지 지도 위 핀을 제자리에 둔다.
  // 그래야 핀과 경계가 함께 옮겨 간다(핀만 먼저 꽂히고 영역이 뒤따라오지 않게). 같은 동 안이거나 경계를 못 받으면 바로 옮긴다.
  // 조회(A05·A07)는 새 핀(pinCenter)으로 바로 시작한다
  const holdPin =
    area === "dong" &&
    layers.radius &&
    boundaryState.loading &&
    shownBoundary !== null &&
    !isInsideBoundary(pinLatLng, shownBoundary);
  const [displayPin, setDisplayPin] = useState(pinCenter);
  const inDongView = area === "dong" && layers.radius;
  const longPressMs = inDongView ? DONG_LONG_PRESS_MS : LONG_PRESS_MS;
  // 행정동 기준인데 그릴 경계가 아직 없으면(처음 그리거나 지도에서 새로 고른 직후) 핀·반경 원을 그리지 않고 기다린다.
  // 경계가 오면 핀과 경계가 함께 나타난다. 경계를 받지 못하면 반경 원으로 보여 준다
  const waitingForBoundary = inDongView && boundaryState.loading && shownBoundary === null;
  if (!holdPin && (displayPin.x !== pinCenter.x || displayPin.y !== pinCenter.y)) setDisplayPin(pinCenter);
  // 동을 아직 모르는 동안은 직전에 보던 동 이름을 둔다(처음에는 고른 동네 이름)
  const dongLabel =
    boundary?.name.split(" ").at(-1) ??
    mapData.summary?.region.dong_name ??
    (regionDongCode === null
      ? (shownBoundary?.name.split(" ").at(-1) ?? neighborhood.shortName)
      : // 지도에서 고른 동은 A04 로 찾은 이름이 관심 상권 이름에 들어 있다
        neighborhood.shortName);
  const stores = mapData.stores;
  const stats = mapData.stats;
  // 행정동 지표는 로그인해야 온다. 잠겨 있거나 자료가 없으면 null
  const dongView = useMemo(() => toDongView(mapData.summary?.dong_stats ?? null), [mapData.summary]);
  const [scaleX, setScaleX] = useState(1);
  useEffect(() => {
    const e = containerRef.current;
    if (!e || "u" < typeof ResizeObserver) return;
    const t = () => {
      const t = e.getBoundingClientRect();
      if (t.width && t.height) {
        setScaleX(Math.max(t.width / MAP_SIZE.width, t.height / MAP_SIZE.height));
      }
    };
    t();
    const s = new ResizeObserver(t);
    s.observe(e);
    return () => s.disconnect();
  }, [showNaver]);
  // 안쪽 여부는 지금 보는 기준을 따른다: 반경 탭은 반경 안, 행정동 탭은 행정동 경계 안
  const storesWithDistance = useMemo(
    () =>
      stores.map((e): PlacedStore => {
        const t = e.x - pinCenter.x;
        const s = e.y - pinCenter.y;
        const r = Math.round(Math.sqrt(t * t + s * s) / MAP_SCALE);
        // 안쪽 여부는 서버가 정한다: 행정동 탭은 `dong_code`, 반경 탭은 `radius` 로 조회한 결과가 모두 안쪽이다
        const inside = true;
        return {
          ...e,
          distM: r,
          inside,
        };
      }),
    [stores, pinCenter],
  );
  const activeInside = useMemo(
    () =>
      storesWithDistance
        .filter((e): e is ActiveStore => "active" === e.status && e.inside)
        .sort((e, t) => e.distM - t.distM),
    [storesWithDistance],
  );
  // 매장 목록도 범례 토글을 따른다: 영업을 끄면 목록·개수가 비어 있다 (SCRUM-360)
  const listedActive = storeKinds.active ? activeInside : NO_ACTIVE;
  // 업종을 여러 개(전체 포함) 고르면 합계 아래에 업종별 표를 둔다. A07 은 업종을 합산해 주므로 업종마다 따로 부른다
  const categorySummaries = useCategorySummaries({
    pin: pinLatLng,
    radiusM,
    categoryIds: singleCategory ? [] : summaryChoices.map((c) => c.id),
    enabled: layers.summary,
    authenticated: !dongLocked,
  });
  // 길게 누르기 시작: 손을 떼기 전에 그 지점의 매장(A05)·요약(A07)을 미리 받는다. 핀이 꽂히면 그 요청을 이어 받는다.
  // 행정동 탭에서는 지금 경계 밖이면 그 지점의 동과 경계(A04·A38)도 미리 받는다
  const prefetchOnPress = (point: { lat: number; lng: number }) => {
    // 핀은 누른 위경도를 지도 좌표로 바꿨다가 다시 위경도로 바꿔 꽂으므로 같은 계산을 거친 좌표로 받는다
    const pin = mapPointToLatLng(latLngToMapPoint(point, origin), origin);
    prefetchMapAreaAt(
      {
        pin,
        radiusM,
        categoryIds: categories.map((c) => c.id),
        allCategoryIds: CATEGORIES.map((c) => c.id),
        authenticated: !dongLocked,
      },
      { area, categoryRows: layers.summary && !singleCategory ? summaryChoices.map((c) => c.id) : [] },
    );
    if (!inDongView || (shownBoundary && isInsideBoundary(point, shownBoundary))) return;
    void prefetchDongBoundaryAt(point.lat, point.lng).then(() => setPrefetchedAt((n) => n + 1));
  };
  const radiusRows = useMemo(
    () => (singleCategory ? null : radiusRowsFrom(summaryChoices, categorySummaries.summaries)),
    [singleCategory, summaryChoices, categorySummaries.summaries],
  );
  const dongStoreRows = useMemo(
    () => (singleCategory || area !== "dong" ? null : dongStoreRowsFrom(summaryChoices, mapData.list)),
    [singleCategory, area, summaryChoices, mapData.list],
  );
  const dongIndicatorRows = useMemo(
    () => (singleCategory ? null : dongIndicatorRowsFrom(summaryChoices, categorySummaries.summaries)),
    [singleCategory, summaryChoices, categorySummaries.summaries],
  );
  // 고른 기준의 합계: 영업·폐업은 A05(반경 또는 행정동), 1년 개업은 반경이면 A07, 행정동이면 A05
  const areaCounts: StoreCounts = {
    active: stats?.activeCount ?? null,
    opened: stats?.opened1y ?? null,
    closed: stats?.closed1y ?? null,
  };
  // 업종별 표는 5줄까지만 보이고 나머지는 `더보기`로 펼친다(전체 9종이면 패널이 길어진다). 조건이 바뀌면 다시 접힌다
  const [moreOpen, setMoreOpen] = useState<{ key: string; ids: string[] }>({ key: "", ids: [] });
  const isMore = (id: string) => moreOpen.key === selectionKey && moreOpen.ids.includes(id);
  const toggleMore = (id: string) =>
    setMoreOpen((prev) => {
      const ids = prev.key === selectionKey ? prev.ids : [];
      return { key: selectionKey, ids: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id] };
    });
  function visibleRows<T>(id: string, rows: readonly T[]): readonly T[] {
    return rows.length > TABLE_PREVIEW_ROWS && !isMore(id) ? rows.slice(0, TABLE_PREVIEW_ROWS) : rows;
  }
  const moreButton = (id: string, total: number) =>
    total > TABLE_PREVIEW_ROWS && (
      <button
        type="button"
        aria-expanded={isMore(id)}
        onClick={() => toggleMore(id)}
        className="flex min-h-9 w-full items-center justify-center gap-1 rounded-xl text-xs font-bold text-ink-500 transition-colors hover:bg-secondary hover:text-primary"
      >
        {isMore(id) ? "접기" : `더보기 (${total - TABLE_PREVIEW_ROWS}개 더)`}
        <ChevronDown
          className={cn("size-3.5 transition-transform duration-200", isMore(id) && "rotate-180")}
          aria-hidden="true"
        />
      </button>
    );
  // 지도에는 선택한 반경(행정동 탭이면 경계) 안의 매장만 그린다
  const storesInside = useMemo(() => storesWithDistance.filter((e) => e.inside), [storesWithDistance]);
  const storesShown = useMemo(() => filterStoresByKind(storesInside, storeKinds), [storesInside, storeKinds]);
  /** 반경 안 영업 매장 목록. 누르면 그 매장을 고르고 지도를 매장 위치로 옮긴다 */
  const storeRows = (
    <ul className="divide-y divide-border overflow-y-auto">
      {0 === listedActive.length ? (
        <li className="p-5 text-center text-sm text-ink-500">
          {!storeKinds.active
            ? "영업 매장 표시를 꺼 두었어요. 지도의 ‘영업’을 누르면 다시 보여요."
            : area === "dong"
              ? `${dongLabel} 안에 영업 매장이 없어요.`
              : "선택 반경 안에 영업 매장이 없어요."}
        </li>
      ) : (
        listedActive.map((e) => {
          const active = selectedStore?.id === e.id;
          return (
            <li key={e.id}>
              {/* 누르면 그 매장을 고르고 지도를 매장 위치로 옮긴다 */}
              <button
                type="button"
                aria-current={active || undefined}
                onClick={() => selectStore(e)}
                className={cn(
                  "flex w-full min-h-16 items-center justify-between gap-3 px-5 py-3 text-left transition-colors",
                  active ? "bg-primary-soft" : "hover:bg-secondary",
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate text-base font-bold text-foreground">{e.name}</span>
                  <span className="block text-sm text-ink-500 tabular-nums">
                    {e.categoryLabel} · {e.licenseYear === null ? "인허가 연도 자료 없음" : `${e.licenseYear}년 인허가`}
                  </span>
                </span>
                <span className="inline-flex items-center justify-center shrink-0 rounded-full bg-primary-soft px-2.5 py-1 text-sm font-bold text-primary tabular-nums">
                  {e.distM}m
                </span>
              </button>
            </li>
          );
        })
      )}
    </ul>
  );
  const peakPct = Math.max(1, ...(dongView?.timeSlots.map((e) => e.pct) ?? []));
  // 분석 결과 내용. 웹은 아래쪽 요약 창에, 앱은 하단 분석창의 결과 화면(resultSlot)에 그린다 (SCRUM-238 비교안)
  const radiusLabel = radiusM >= 1000 ? "1km" : `${radiusM}m`;
  /** 매장 수 카드(영업·1년 개업·1년 폐업). where 는 `반경 500m`·`공덕동 안`처럼 어디서 셌는지 */
  const storeCounts = (
    where: string,
    counts: StoreCounts,
    rows: CategoryCountsRow[] | null,
    { loading, rowsLoading }: { loading: boolean; rowsLoading: boolean },
  ) => {
    // 행정동 업종별 표는 영업 수만 있다(폐업 매장은 업종을 공개하지 않는다). 값이 하나도 없는 열은 그리지 않는다
    const showFlows = rows?.some((r) => r.counts.opened !== null || r.counts.closed !== null) ?? false;
    const flowCols = showFlows || rowsLoading;
    return (
      <section aria-label={`${where} 매장 수`} className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex rounded-full items-center gap-1.5 border border-ink-200 bg-card px-2.5 py-1 text-[11px] font-bold text-ink-700">
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-ink-400" />
            {where} · 인허가 기준 · {allCategories ? "전체" : categoriesTitle}
          </span>
          <span className="text-xs text-ink-500 tabular-nums">1~4건은 5건 미만 표기</span>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl border border-border bg-secondary px-1 py-3">
            <div className="text-sm text-ink-600">{singleCategory ? "영업 동일업종" : "영업 매장"}</div>
            <div className="mt-0.5 text-lg font-extrabold text-foreground tabular-nums">
              <ValueSlot text={numText(counts.active, loading)} className="w-12" />
            </div>
          </div>
          <div className="rounded-2xl border border-success-line bg-success-soft px-1 py-3">
            <div className="text-sm text-success-700">1년 개업</div>
            <div className="mt-0.5 text-lg font-extrabold text-success-700 tabular-nums">
              <ValueSlot text={countText(counts.opened, loading)} className="w-12" />
            </div>
          </div>
          <div className="rounded-2xl border border-destructive-line bg-destructive-soft px-1 py-3">
            <div className="text-sm text-destructive-700">1년 폐업</div>
            <div className="mt-0.5 text-lg font-extrabold text-destructive tabular-nums">
              <ValueSlot text={countText(counts.closed, loading)} className="w-12" />
            </div>
          </div>
        </div>
        {rows && (
          // 업종별 매장 수. 행을 누르면 그 업종을 골라 둔 채로 진단 확인 창을 연다
          <table className="w-full table-fixed text-sm tabular-nums">
            <caption className="sr-only">{where} 업종별 매장 수</caption>
            <thead>
              <tr className="text-xs text-ink-500">
                <th scope="col" className="w-[34%] py-1 text-left font-medium">
                  업종
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  영업
                </th>
                {flowCols && (
                  <>
                    <th scope="col" className="py-1 text-right font-medium">
                      1년 개업
                    </th>
                    <th scope="col" className="py-1 text-right font-medium">
                      1년 폐업
                    </th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {visibleRows(where, rows).map(({ category: c, counts: row }) => (
                <tr key={c.id}>
                  <th scope="row" className="py-0.5 text-left">
                    <button
                      type="button"
                      onClick={() => openConfirm("diagnose", c)}
                      aria-label={`${c.label}${particleRo(c.label)} 진단하기`}
                      className="-ml-1 inline-flex min-h-9 items-center gap-0.5 rounded-lg px-1 font-bold text-foreground transition-colors hover:text-primary"
                    >
                      {c.label}
                      <ChevronRight className="size-3.5 text-ink-400" aria-hidden="true" />
                    </button>
                  </th>
                  <td className="py-0.5 text-right text-ink-700">
                    <ValueSlot text={numText(row.active, loading)} className="w-8" />
                  </td>
                  {flowCols && (
                    <>
                      <td className="py-0.5 text-right text-success-700">
                        <ValueSlot text={countText(row.opened, rowsLoading)} className="w-8" />
                      </td>
                      <td className="py-0.5 text-right text-destructive-700">
                        <ValueSlot text={countText(row.closed, rowsLoading)} className="w-8" />
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {rows && moreButton(where, rows.length)}
      </section>
    );
  };
  /** 행정동 상권 지표(A07 dong_stats). 로그인 전에는 잠근다. 업종을 여러 개 고르면 추정매출·개업률·폐업률을 업종별 표로 본다 */
  const indicatorTitle = singleCategory ? singleCategory.label : allCategories ? "전체" : categoriesTitle;
  const dongIndicators = (
    <section aria-label={`${dongLabel} 상권 지표`}>
      {dongLocked ? (
        <div className="space-y-3 rounded-2xl border border-border bg-secondary p-4">
          <span className="inline-flex rounded-full items-center gap-1.5 border border-ink-200 bg-card px-2.5 py-1 text-[11px] font-bold text-ink-700">
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-ink-400" />
            {dongLabel} 집계
          </span>
          <p className="flex gap-2 text-sm text-ink-600">
            <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            유동인구·추정매출·개업·폐업률은 로그인하면 볼 수 있어요. 로그인하면 지금 고른 동네·반경·업종으로 돌아와요.
          </p>
          {onLogin && (
            <button
              type="button"
              onClick={onLogin}
              className="flex min-h-12 w-full items-center justify-center gap-1.5 rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              <LogIn className="size-4" aria-hidden="true" />
              로그인하고 보기
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3 rounded-2xl border border-border bg-secondary p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex rounded-full items-center gap-1.5 border border-ink-200 bg-card px-2.5 py-1 text-[11px] font-bold text-ink-700">
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-ink-400" />
              {dongLabel} 집계{dongView ? ` · ${dongView.quarter}` : ""} · {indicatorTitle}
            </span>
            {dongView && singleCategory && (
              <span className="text-sm font-bold text-primary tabular-nums">
                추정매출 {manText(dongView.avgSalesMan)}
              </span>
            )}
          </div>
          {!dongView ? (
            mapData.summaryLoading ? (
              <DongIndicatorsSkeleton withRates={singleCategory !== null} />
            ) : mapData.summaryError ? (
              <div className="flex items-center justify-between gap-2" role="alert">
                <p className="text-sm text-destructive">이 동네 집계를 불러오지 못했어요.</p>
                <button
                  type="button"
                  onClick={mapData.retry}
                  className="min-h-11 shrink-0 rounded-full border border-input bg-card px-3.5 text-sm font-bold text-ink-600 hover:border-brand-light"
                >
                  다시 시도
                </button>
              </div>
            ) : (
              <p className="text-sm text-ink-600">이 동네의 집계 자료가 아직 없어요.</p>
            )
          ) : (
            <>
              {/* 유동인구·시간대는 동 하나 기준이라 한 번만 보여 준다 */}
              <div className="flex items-center justify-between text-sm text-ink-600 tabular-nums">
                <span>
                  유동인구{" "}
                  {dongView.floatingPop === null ? NO_DATA : `${dongView.floatingPop.toLocaleString("ko-KR")}명`}
                </span>
                {singleCategory && (
                  <span>
                    개업 {pctText(dongView.openRatePct)} · 폐업 {pctText(dongView.closeRatePct)}
                  </span>
                )}
              </div>
              {dongIndicatorRows && (
                // 추정매출·개업률·폐업률은 업종마다 달라 업종별 표로 보여 준다(업종마다 부른 A07)
                <table className="w-full table-fixed text-sm tabular-nums">
                  <caption className="sr-only">{dongLabel} 업종별 집계</caption>
                  <thead>
                    <tr className="text-xs text-ink-500">
                      <th scope="col" className="w-[34%] py-1 text-left font-medium">
                        업종
                      </th>
                      <th scope="col" className="py-1 text-right font-medium">
                        추정매출
                      </th>
                      <th scope="col" className="py-1 text-right font-medium">
                        개업
                      </th>
                      <th scope="col" className="py-1 text-right font-medium">
                        폐업
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {visibleRows("dong-indicators", dongIndicatorRows).map(({ category: c, view }) => (
                      <tr key={c.id}>
                        <th scope="row" className="py-1.5 text-left font-bold text-foreground">
                          {c.label}
                        </th>
                        <td className="py-1.5 text-right text-ink-700">
                          <ValueSlot
                            text={view ? manText(view.avgSalesMan) : categorySummaries.loading ? null : NO_DATA}
                            className="w-12"
                          />
                        </td>
                        <td className="py-1.5 text-right text-success-700">
                          <ValueSlot
                            text={view ? pctText(view.openRatePct) : categorySummaries.loading ? null : "-"}
                            className="w-8"
                          />
                        </td>
                        <td className="py-1.5 text-right text-destructive-700">
                          <ValueSlot
                            text={view ? pctText(view.closeRatePct) : categorySummaries.loading ? null : "-"}
                            className="w-8"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {dongIndicatorRows && moreButton("dong-indicators", dongIndicatorRows.length)}
              <div className="grid h-16 grid-cols-6 items-end gap-1.5 pt-1">
                {dongView.timeSlots.map((e) => {
                  const s = e.pct === peakPct;
                  const r = Math.max(22, Math.round((e.pct / peakPct) * 100));
                  return (
                    <div className="flex h-full flex-col items-center justify-end" key={e.slot}>
                      <div className="flex h-10 w-full items-end overflow-hidden rounded-t bg-line">
                        <div
                          style={{
                            height: `${r}%`,
                          }}
                          className={`w-full rounded-t ${s ? "bg-brand-light" : "bg-ink-200"}`}
                        />
                      </div>
                      <span className={`mt-1 text-xs tabular-nums ${s ? "font-bold text-primary" : "text-ink-500"}`}>
                        {e.slot.slice(0, 2)}시
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
  const summaryBody = (
    <div
      data-coach="explore-summary"
      className="max-h-[min(460px,55dvh)] space-y-4 overflow-y-auto p-5 md:max-h-none md:overflow-visible sheet:max-h-none sheet:space-y-3 sheet:overflow-visible sheet:p-4"
    >
      {/* 고른 기준의 결과만 보여 준다. 지도에 그린 범위(반경 원·행정동 경계)와 요약의 범위가 어긋나지 않게 다른 기준은 펼쳐 보지 않는다 */}
      {area === "dong" ? (
        <>
          {storeCounts(`${dongLabel} 안`, areaCounts, dongStoreRows, { loading: mapData.loading, rowsLoading: false })}
          {dongIndicators}
          <BoundaryNote state={boundaryState} />
        </>
      ) : (
        storeCounts(`반경 ${radiusLabel}`, areaCounts, radiusRows, {
          loading: mapData.loading || mapData.summaryLoading,
          rowsLoading: categorySummaries.loading,
        })
      )}
      {/* 다음 행동 버튼은 요약을 스크롤해도 창 아래에 붙어 있다 (웹 요약 창·앱 분석창 모두 이 창 안에서 스크롤된다) */}
      <div className="sticky bottom-0 z-10 -mx-5 -mb-5 grid grid-cols-2 gap-2 border-t border-border bg-card/95 px-5 pt-3 pb-5 sheet:-mx-4 sheet:-mb-4 sheet:px-4 sheet:pt-2.5 sheet:pb-4">
        <button
          type="button"
          onClick={() => openConfirm("diagnose")}
          data-coach="explore-go-diagnose"
          className="flex min-h-12 items-center justify-center gap-1.5 rounded-2xl bg-primary text-sm font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          <Calculator className="size-4" aria-hidden="true" />이 자리 진단하기
        </button>
        <button
          type="button"
          onClick={() => openConfirm("contract")}
          className="flex min-h-12 items-center justify-center gap-1.5 rounded-2xl border border-input bg-card text-sm font-bold text-ink-600 transition-colors hover:border-brand-light hover:text-primary"
        >
          <FileText className="size-4" aria-hidden="true" />
          계약서 검토하기
        </button>
      </div>
    </div>
  );
  const confirmDialog = (
    <AlertDialog open={confirmGo !== null} onOpenChange={(open) => !open && setConfirmGo(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogIcon>{confirmGo?.action === "contract" ? <FileText /> : <Calculator />}</AlertDialogIcon>
          <AlertDialogTitle>{confirmGo ? goConfirmTitle(confirmGo.action, confirmGo.picked) : ""}</AlertDialogTitle>
          <AlertDialogDescription>
            진단과 계약서 검토는 업종 하나로 해요. 아래에서 하나를 골라 주세요.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {/* 확인 창은 업종이 여러 개·전체일 때만 뜬다(하나면 바로 간다) */}
        <div role="radiogroup" aria-label="진단할 업종" className="flex flex-wrap justify-center gap-1.5">
          {summaryChoices.map((c) => {
            const on = confirmGo?.picked?.id === c.id;
            return (
              <button
                type="button"
                role="radio"
                aria-checked={on}
                key={c.id}
                onClick={() => setConfirmGo((prev) => (prev ? { ...prev, picked: c } : prev))}
                className={cn(
                  "min-h-11 rounded-full border px-3.5 text-sm font-bold transition-colors",
                  on
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input bg-card text-ink-600 hover:border-brand-light",
                )}
              >
                {c.label}
              </button>
            );
          })}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>취소</AlertDialogCancel>
          <AlertDialogAction
            disabled={!confirmGo?.picked}
            onClick={() => {
              const go = confirmGo;
              if (!go?.picked) return;
              if (go.action === "contract") onGoContract(go.picked);
              else onGoDiagnose(go.picked);
            }}
          >
            {confirmGo?.action === "contract" ? "계약서 검토하기" : "진단하기"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  // 앱: 고른 기준의 요약 · 매장 목록 탭
  const appTabs = (
    <div role="tablist" aria-label="분석 결과" className="grid grid-cols-2 gap-1 border-b border-border p-1.5">
      {(
        [
          ["summary", area === "dong" ? `${dongLabel} 기준` : `반경 ${radiusLabel} 기준`],
          ["stores", `매장 ${listedActive.length}`],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={summaryView === id}
          onClick={() => setSummaryView(id)}
          className={cn(
            "relative min-h-11 truncate rounded-2xl px-1 text-sm font-bold tabular-nums transition-colors",
            summaryView === id ? "text-primary" : "text-ink-500 hover:bg-secondary",
          )}
        >
          {summaryView === id && (
            <motion.span
              layoutId="app-area-tab-pill"
              transition={{ type: "spring", stiffness: 520, damping: 40 }}
              aria-hidden="true"
              className="absolute inset-0 rounded-2xl bg-primary-soft"
            />
          )}
          <span className="relative">{label}</span>
        </button>
      ))}
    </div>
  );
  const appStores = (
    <div role="tabpanel" className="max-h-[min(460px,55dvh)] overflow-y-auto sheet:max-h-none">
      {/* 어느 기준의 매장인지 알린다(시작 패널에서 고른 반경·행정동) */}
      <p className="px-5 pt-3 text-xs font-bold text-ink-500">
        {area === "dong" ? `${dongLabel} 안` : `반경 ${radiusLabel} 안`} 영업 매장 {listedActive.length}곳
      </p>
      {area === "dong" && (
        <div className="px-5">
          <BoundaryNote state={boundaryState} />
        </div>
      )}
      {storeRows}
    </div>
  );

  // 범례 겸 토글 (SCRUM-360): 지도 마커와 같은 모양(영업 동그라미·폐업 네모). 눌러서 그 종류를 지도에서 켜고 끈다.
  // 켜진 칩은 옅은 마커 색 바탕, 꺼진 칩은 색을 뺀다(회색 아이콘·글씨).
  // web: 넓은 화면 웹 — 초기화·매장 목록 버튼과 같은 높이(44px)·글자. 아니면 좁은 화면·앱용 작은 크기
  const storeLegend = (web: boolean) => {
    const chip = web
      ? "h-[34px] gap-1.5 pr-3.5 pl-1.5"
      : // 보이는 칩은 작게 두고 누르는 영역만 위아래로 넓힌다
        "gap-1.5 py-1 pr-2.5 pl-1 after:absolute after:-inset-y-1.5 after:inset-x-0 after:content-['']";
    // 꺼진 칩: 흰 바탕에 살짝 떠 있는 그림자로 누를 수 있는 버튼임을 보인다. 켜진 칩은 그림자 없이 색 바탕(눌린 상태)
    const off = "border-transparent bg-white text-ink-600 shadow-[0_1px_6px_rgb(0_0_0/0.1)] hover:bg-line/60";
    return (
      // 칩 두 개와 (둘 다 끈 경우) 안내 문구를 흰 틀 하나에 담는다. 문구는 칩 아래 둘째 줄로 틀을 늘려 넣는다.
      // 모서리는 한 줄일 때 알약 모양이 되도록 높이의 절반으로 둔다
      <div
        role="group"
        aria-label="지도에 표시할 매장"
        className={cn(
          "pointer-events-auto flex flex-col border border-input bg-white/95 p-1",
          web
            ? "rounded-[22px] text-sm font-bold shadow-md"
            : "rounded-[19px] text-xs font-semibold shadow-sm app:border-border app:text-[11px] app:shadow-float",
        )}
      >
        <div className={cn("flex items-center", web ? "gap-1" : "gap-2")}>
          <button
            type="button"
            aria-pressed={storeKinds.active}
            title={storeKinds.active ? "영업 매장을 지도에서 숨기기" : "영업 매장을 지도에 보이기"}
            onClick={() => toggleKind("active")}
            className={cn(
              LEGEND_TOGGLE,
              chip,
              storeKinds.active ? "border-transparent bg-brand-100 text-primary" : off,
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "flex items-center justify-center rounded-full border-[1.5px] border-white bg-brand text-white transition-opacity",
                web ? "size-[22px] [&>svg]:size-3" : "size-[18px] [&>svg]:size-2.5",
                !storeKinds.active && "opacity-40 grayscale",
              )}
              dangerouslySetInnerHTML={{ __html: STORE_ICON_SM }}
            />
            영업
          </button>
          <button
            type="button"
            aria-pressed={storeKinds.closed_1y}
            title={storeKinds.closed_1y ? "1년 내 폐업 자리를 지도에서 숨기기" : "1년 내 폐업 자리를 지도에 보이기"}
            onClick={() => toggleKind("closed_1y")}
            className={cn(
              LEGEND_TOGGLE,
              chip,
              storeKinds.closed_1y ? "border-transparent bg-map-closed-light text-ink-700" : off,
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "flex items-center justify-center border border-white bg-map-closed-stroke text-white transition-opacity",
                web ? "size-5 rounded-[7px] [&>svg]:size-3" : "size-4 rounded-[6px] [&>svg]:size-2.5",
                !storeKinds.closed_1y && "opacity-40",
              )}
              dangerouslySetInnerHTML={{ __html: CLOSED_ICON }}
            />
            1년 내 폐업
          </button>
        </div>
        {noKindsNote(web)}
      </div>
    );
  };
  /** 둘 다 끄면 지도가 빈 것처럼 보이므로 범례 틀 안 둘째 줄에 알린다 */
  // 아이콘은 `영업` 아이콘과, 글씨 끝은 `1년 내 폐업`의 끝 글자와 같은 세로줄에 둔다
  // (왼쪽 = 칩 테두리 1px + 칩 왼쪽 여백, 오른쪽 = 칩 오른쪽 여백 + 칩 테두리 1px). 폭은 칩 줄이 정한다(w-0 min-w-full)
  const noKindsNote = (web: boolean) => (
    <div aria-live="polite" className="w-0 min-w-full">
      {noStoreKindShown(storeKinds) && (
        <p
          className={cn(
            "flex items-center justify-between gap-1 font-semibold whitespace-nowrap text-ink-700",
            web ? "pt-1.5 pr-[15px] pb-1 pl-[7px] text-[13px]" : "pt-1 pr-[11px] pb-0.5 pl-[5px] text-[11px]",
          )}
        >
          <Info className={cn("shrink-0 fill-ink-700 text-white", web ? "size-4" : "size-3")} aria-hidden="true" />
          표시할 매장 상태를 켜주세요
        </p>
      )}
    </div>
  );

  // 넓은 화면 웹의 길게 누르기 안내. 위쪽 버튼 줄(초기화·매장 목록·범례)과 같은 높이·모양으로, 보이는 지도(사이드 패널 오른쪽)의 가운데에 둔다.
  // 지도 폭 전체인 줄을 패널 폭의 절반(clamp(340px,28%,400px) / 2)만큼 오른쪽으로 옮기고, 패널을 접으면 되돌린다.
  // translate 의 %는 이 줄(=지도) 폭 기준이라 패널 폭 식과 같아진다. 움직임은 패널과 똑같이 둔다.
  // 범례·버튼이 있는데 화면이 좁으면(1360px 미만) 겹치지 않게 한 줄 아래로 내린다
  const showWebHint = Boolean(onLongPress) && !hintSeen && !picking;
  const webHint = (
    <div
      className={cn(
        "pointer-events-none absolute inset-x-0 top-3 z-10 hidden md:block app:hidden",
        "side:translate-x-[clamp(170px,14%,200px)] side:transition-transform side:duration-300 side:ease-out motion-reduce:transition-none",
        "side:group-has-[[data-side-collapsed]]/explore:translate-x-0",
        layers.stores && "max-[1359px]:top-[68px]",
      )}
    >
      <div
        role="note"
        className="pointer-events-auto mx-auto flex h-11 w-max max-w-[min(520px,calc(100%-32rem))] items-center gap-2 rounded-full border border-input bg-white/95 pr-1.5 pl-4 text-sm text-ink-700 shadow-md side:max-w-none"
      >
        <MousePointer2 className="size-4 shrink-0 text-brand" aria-hidden="true" />
        <span className="side:whitespace-nowrap">
          지도에서 마우스 <b className="font-extrabold text-foreground">왼쪽 버튼을 꾹 누르면</b> 그 자리로 반경이
          옮겨져요
        </span>
        <button
          type="button"
          onClick={dismissHint}
          aria-label="안내 닫기"
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-ink-500 transition-colors hover:bg-secondary hover:text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="relative w-full overflow-hidden bg-map-bg select-none h-[calc(100dvh-7.5rem-var(--safe-bottom))] min-h-[520px] md:h-[calc(100dvh-4rem)] md:min-h-[600px] app:h-full app:min-h-0">
      {layers.stores && mapData.loading && (
        // 매장을 받는 동안 지도를 흐리게 덮고 마스코트와 움직이는 점을 보여 준다. 다 받으면 걷혀 매장이 뜬다.
        // 캐시된 조건은 loading 이 false 라 이 표시가 뜨지 않는다. 그래서 기다리지 않고 핀이 바뀌는 즉시 보여 준다(SCRUM-374).
        // 화면 전체(조건 패널·하단 시트 포함)를 70% 흰 막으로 덮고, 마스코트는 그 위 정가운데에 둔다.
        // 패널이 흰색이라 20%로는 덮인 줄 모르고 마스코트 글자가 패널 글자와 섞여서 70%로 짙게 덮는다.
        // 앱·좁은 화면: 패널보다 앞(z-40)이라 시트에 가려지지 않는다. 받는 동안에는 지도와 시트를 누를 수 없다.
        // 넓은 화면 웹: 지도만 덮는다. 지도 위 버튼(z-20)보다 앞, 조건 패널·접기 탭(z-30)보다 뒤(z-25)라
        // 받는 동안에도 조건을 보고 고칠 수 있다. 마스코트는 보이는 지도(패널 오른쪽)의 가운데로 패널 폭의 절반만큼 옮기고,
        // 패널을 접으면 되돌린다(길게 누르기 안내와 같은 방식)
        <div className="absolute inset-0 z-40 bg-white/70 backdrop-blur-sm side:z-[25]">
          <div
            className={cn(
              "absolute inset-0 flex items-center justify-center",
              "side:translate-x-[clamp(170px,14%,200px)] side:transition-transform side:duration-300 side:ease-out motion-reduce:transition-none",
              "side:group-has-[[data-side-collapsed]]/explore:translate-x-0",
            )}
          >
            <MascotLoader instant motion="walk" message="매장을 불러오는 중이에요…" />
          </div>
        </div>
      )}
      {/* 사용법 안내가 `지도를 길게 눌러 보세요`를 짚는 자리. 눈에 보이지 않고 누름을 가로채지 않는다 */}
      <div
        aria-hidden="true"
        data-coach="explore-map"
        className="pointer-events-none absolute top-[36%] left-1/2 size-28 -translate-x-1/2 -translate-y-1/2 rounded-full"
      />
      {showWebHint && webHint}
      {/* 앱 전용 길게 누르기 안내 (SCRUM-321). 웹 안내(위)는 마우스 기준이라 앱에서는 손가락 기준으로 따로 둔다.
          상단 바 아래에 두고, 닫기 버튼은 44px 터치 영역을 지킨다. 웹에서는 `app:` 변형이 없어 보이지 않는다 */}
      {onLongPress && !hintSeen && !picking && (
        <div
          role="note"
          className="pointer-events-auto absolute inset-x-edge top-[calc(var(--edge)*2+var(--ctrl-h)+var(--safe-top))] z-10 hidden items-center gap-2 rounded-2xl border border-border bg-card py-0 pr-1 pl-3.5 text-[13px] leading-snug text-ink-700 shadow-float app:flex"
        >
          <Pointer className="size-4 shrink-0 text-brand" aria-hidden="true" />
          <span className="min-w-0 flex-1 py-2.5">
            지도를 <b className="font-extrabold text-foreground">꾹 누르면</b> 그 자리로 반경이 옮겨져요
          </span>
          <button
            type="button"
            onClick={dismissHint}
            aria-label="안내 닫기"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-500 active:bg-secondary"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}
      {clientId !== null && showNaver ? (
        <NaverMapLayer
          clientId={clientId}
          origin={origin}
          pinCenter={displayPin}
          radiusM={radiusM}
          showPin={layers.pin && !waitingForBoundary}
          showRadius={layers.radius && !waitingForBoundary}
          area={area}
          boundary={layers.radius ? shownBoundary : null}
          draftPin={draftPin}
          stores={layers.stores ? storesShown : NO_STORES}
          selectedStoreId={selectedStore?.id ?? null}
          onPressMap={(point) => {
            if (!pinMovable) return;
            selectStore(null);
            onMovePin(point);
          }}
          longPressMs={longPressMs}
          onLongPressStart={prefetchOnPress}
          onLongPressMap={
            onLongPress
              ? (point) => {
                  selectStore(null);
                  dismissHint();
                  onLongPress(point);
                }
              : undefined
          }
          onSelectStore={(id) => selectStore(storesWithDistance.find((store) => store.id === id) ?? null)}
          onLoadError={() => setNaverFailed(true)}
          cursor={pickCursor}
          flyTo={flyTo}
          myLocation={myLocation}
        />
      ) : (
        <svg
          ref={containerRef}
          viewBox={`0 0 ${MAP_SIZE.width} ${MAP_SIZE.height}`}
          preserveAspectRatio="xMidYMid slice"
          onPointerDown={(e) => {
            if (!onLongPress) return;
            cancelLongPress();
            const { clientX, clientY } = e;
            longPress.current = {
              x: clientX,
              y: clientY,
              timer: window.setTimeout(() => {
                longPress.current = null;
                const point = toMapPoint(clientX, clientY);
                if (!point) return;
                // 길게 누른 뒤 손을 떼면 click 도 오므로 한 번 무시한다
                suppressClick.current = true;
                selectStore(null);
                onLongPress(point);
              }, longPressMs),
            };
          }}
          onPointerMove={(e) => {
            const start = longPress.current;
            if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > LONG_PRESS_SLOP_PX) cancelLongPress();
          }}
          onPointerUp={cancelLongPress}
          onPointerCancel={cancelLongPress}
          onPointerLeave={cancelLongPress}
          onContextMenu={(e) => {
            // 휴대폰에서 길게 누르면 뜨는 메뉴를 막는다
            if (onLongPress) e.preventDefault();
          }}
          onClick={(e) => {
            if (suppressClick.current) {
              suppressClick.current = false;
              return;
            }
            if (!pinMovable) return;
            const point = toMapPoint(e.clientX, e.clientY);
            if (!point) return;
            selectStore(null);
            onMovePin(point);
          }}
          className={cn("w-full h-full block", pinMovable && "cursor-crosshair")}
          style={pickCursor ? { cursor: pickCursor } : undefined}
          role="application"
          aria-label={layers.pin ? `${neighborhood.name} 반경 탐색 지도` : "상권 탐색 지도"}
        >
          <defs>
            <radialGradient id="fullRadiusGrad" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--brand-light)" stopOpacity="0.22" />
              <stop offset="78%" stopColor="var(--brand-light)" stopOpacity="0.11" />
              <stop offset="100%" stopColor="var(--brand)" stopOpacity="0.24" />
            </radialGradient>
            <filter id="fullPinShadow" x="-40%" y="-40%" width="180%" height="180%">
              <feDropShadow dx="0" dy="3" stdDeviation="3" floodColor="var(--foreground)" floodOpacity="0.26" />
            </filter>
          </defs>
          <rect x="0" y="0" width={MAP_SIZE.width} height={MAP_SIZE.height} fill="var(--map-bg)" />
          <g fill="var(--map-block)" stroke="var(--map-block-line)" strokeWidth="1">
            <rect x="28" y="28" width="125" height="82" rx="10" />
            <rect x="172" y="28" width="142" height="82" rx="10" />
            <rect x="338" y="28" width="145" height="82" rx="10" />
            <rect x="505" y="28" width="128" height="82" rx="10" />
            <rect x="652" y="28" width="120" height="82" rx="10" />
            <rect x="28" y="132" width="125" height="92" rx="10" />
            <rect x="172" y="132" width="142" height="92" rx="10" />
            <rect x="448" y="132" width="140" height="92" rx="10" />
            <rect x="610" y="132" width="160" height="92" rx="10" />
            <rect x="28" y="268" width="132" height="96" rx="10" />
            <rect x="180" y="268" width="148" height="96" rx="10" />
            <rect x="458" y="268" width="140" height="96" rx="10" />
            <rect x="618" y="268" width="152" height="96" rx="10" />
            <rect x="180" y="384" width="148" height="88" rx="10" />
            <rect x="458" y="384" width="140" height="88" rx="10" />
          </g>
          <g>
            {neighborhood.mapStyle.parkPolys.map((e, s) => (
              <polygon
                points={e}
                fill="var(--map-park)"
                stroke="var(--map-park-line)"
                strokeWidth="1.5"
                strokeLinejoin="round"
                key={s}
              />
            ))}
          </g>
          <path
            d={neighborhood.mapStyle.riverPath}
            fill="none"
            stroke="var(--map-water)"
            strokeWidth="26"
            strokeLinecap="round"
          />
          <path
            d={neighborhood.mapStyle.riverPath}
            fill="none"
            stroke="var(--map-water-line)"
            strokeWidth="4"
            strokeDasharray="16 14"
            strokeLinecap="round"
          />
          <g stroke="var(--card)" strokeWidth="6" opacity="0.82">
            <line x1="0" y1="120" x2="800" y2="120" />
            <line x1="0" y1="374" x2="800" y2="374" />
            <line x1="162" y1="0" x2="162" y2="500" />
            <line x1="600" y1="0" x2="600" y2="500" />
          </g>
          <g stroke="var(--card)" strokeWidth="14" strokeLinecap="round">
            <path d={neighborhood.mapStyle.mainRoadA} fill="none" />
            <path d={neighborhood.mapStyle.mainRoadB} fill="none" />
          </g>
          <g stroke="var(--map-road-dash)" strokeWidth="2.2" strokeDasharray="10 8">
            <path d={neighborhood.mapStyle.mainRoadA} fill="none" />
            <path d={neighborhood.mapStyle.mainRoadB} fill="none" />
          </g>
          {layers.pin && (
            <g
              transform={`translate(${neighborhood.mapStyle.station.x}, ${neighborhood.mapStyle.station.y})`}
              style={{
                pointerEvents: "none",
              }}
            >
              <circle cx="0" cy="0" r="8" fill="var(--card)" stroke="var(--foreground)" strokeWidth="2.5" />
              <text x="12" y="4" fill="var(--foreground)" fontSize="11.5" fontWeight="800">
                {neighborhood.mapStyle.station.name}
              </text>
            </g>
          )}
          {layers.radius && shownBoundary && (
            // 행정동 탭: 반경 원 대신 행정동 경계를 같은 모양(주황 점선·옅은 채움)으로 그린다
            <path
              d={boundaryPath(shownBoundary, origin)}
              fill="var(--brand-light)"
              fillOpacity="0.12"
              fillRule="evenodd"
              stroke="var(--brand)"
              strokeOpacity="0.9"
              strokeWidth="1.8"
              strokeDasharray="10 7"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              // 탭을 바꾸면 원과 경계가 서로 겹쳐 사라지고 나타난다(경계는 살짝 커지며 자리 잡는다)
              style={{
                pointerEvents: "none",
                opacity: area === "dong" ? 1 : 0,
                scale: area === "dong" ? "1" : "0.92",
                transformBox: "fill-box",
                transformOrigin: "center",
                transition: "opacity 450ms ease, scale 600ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            />
          )}
          {layers.radius && (
            <g
              style={{
                pointerEvents: "none",
                opacity: area === "radius" ? 1 : 0,
                transition: "opacity 450ms ease",
              }}
            >
              <circle
                cx={displayPin.x}
                cy={displayPin.y}
                r={radiusPx}
                fill="url(#fullRadiusGrad)"
                stroke="none"
                style={{
                  transition: "all 260ms cubic-bezier(0.22, 1, 0.36, 1)",
                }}
              />
              <circle
                cx={displayPin.x}
                cy={displayPin.y}
                r={radiusPx}
                fill="none"
                stroke="var(--card)"
                strokeOpacity="0.75"
                strokeWidth="5"
                vectorEffect="non-scaling-stroke"
                style={{
                  transition: "all 260ms cubic-bezier(0.22, 1, 0.36, 1)",
                }}
              />
              <circle
                cx={displayPin.x}
                cy={displayPin.y}
                r={radiusPx}
                fill="none"
                stroke="var(--brand)"
                strokeOpacity="0.9"
                strokeWidth="1.8"
                strokeDasharray="10 7"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                style={{
                  transition: "all 260ms cubic-bezier(0.22, 1, 0.36, 1)",
                }}
              />
              <g
                transform={`translate(${displayPin.x}, ${Math.max(26, displayPin.y - radiusPx - 10)})`}
                style={{
                  transition: "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)",
                }}
              >
                <rect x="-36" y="-11" width="72" height="21" rx="10.5" fill="var(--brand)" />
                <text x="0" y="3.5" textAnchor="middle" fill="var(--card)" fontSize="10.5" fontWeight="800">
                  반경 {radiusM >= 1000 ? "1km" : `${radiusM}m`}
                </text>
              </g>
            </g>
          )}
          {layers.stores && (
            // 예시 그림 지도: 네이버지도와 같은 규칙으로 그린다. 영업은 주황 동그라미, 1년 내 폐업은 회색 네모.
            // 모두 눌러서 매장 정보 창을 연다. 마우스를 올린 매장은 맨 위로 올라온다(그리는 순서를 바꾼다)
            <g>
              {[...filterStoresByKind(storesWithDistance, storeKinds)]
                .sort(
                  (a, b) =>
                    storeOrder(a, selectedStore?.id, hoveredStoreId) - storeOrder(b, selectedStore?.id, hoveredStoreId),
                )
                .map((e) => {
                  const selected = selectedStore?.id === e.id;
                  const hovered = hoveredStoreId === e.id;
                  const closed = e.status === "closed_1y";
                  const size = (selected ? 9 : e.inside ? 6.5 : 5) * (hovered ? 1.2 : 1);
                  return (
                    <g
                      key={e.id}
                      role="button"
                      aria-label={closed ? "1년 내 폐업한 자리" : `${e.name} 매장 정보`}
                      onClick={(t) => {
                        t.stopPropagation();
                        selectStore(e);
                      }}
                      onPointerEnter={() => setHoveredStoreId(e.id)}
                      onPointerLeave={() => setHoveredStoreId((id) => (id === e.id ? null : id))}
                      className="cursor-pointer"
                    >
                      {selected && <circle cx={e.x} cy={e.y} r="15" fill="var(--brand-light)" opacity="0.25" />}
                      {closed ? (
                        <rect
                          x={e.x - size}
                          y={e.y - size}
                          width={size * 2}
                          height={size * 2}
                          rx={size * 0.45}
                          fill={e.inside ? "var(--map-closed-stroke)" : "var(--map-closed-light)"}
                          stroke="var(--card)"
                          strokeWidth="1.5"
                        />
                      ) : (
                        <circle
                          cx={e.x}
                          cy={e.y}
                          r={size}
                          fill={selected ? "var(--primary)" : "var(--card)"}
                          stroke={e.inside ? "var(--brand-light)" : "var(--map-store-out)"}
                          strokeWidth="2.2"
                        />
                      )}
                      {closed ? (
                        <path
                          d={`M ${e.x - size * 0.4} ${e.y - size * 0.4} L ${e.x + size * 0.4} ${e.y + size * 0.4} M ${e.x + size * 0.4} ${e.y - size * 0.4} L ${e.x - size * 0.4} ${e.y + size * 0.4}`}
                          stroke={e.inside ? "var(--card)" : "var(--map-closed-stroke)"}
                          strokeWidth="1.6"
                          strokeLinecap="round"
                        />
                      ) : (
                        <circle
                          cx={e.x}
                          cy={e.y}
                          r={size * 0.38}
                          fill={selected ? "var(--card)" : e.inside ? "var(--brand)" : "var(--map-store-out)"}
                        />
                      )}
                    </g>
                  );
                })}
            </g>
          )}
          {myLocation?.point && (
            // GPS 버튼으로 찾은 내 위치: 퍼지는 고리와 깜빡이는 파란 점 (key 가 바뀌면 처음부터 다시)
            <g key={myLocation.key} style={{ pointerEvents: "none" }} aria-hidden="true">
              <circle
                cx={myLocation.point.x}
                cy={myLocation.point.y}
                r="16"
                fill="var(--map-me)"
                opacity="0.25"
                className="origin-center [transform-box:fill-box] motion-safe:animate-[me-ring_1.4s_ease-out_infinite]"
              />
              <circle
                cx={myLocation.point.x}
                cy={myLocation.point.y}
                r="7"
                fill="var(--map-me)"
                stroke="var(--card)"
                strokeWidth="2.5"
                className="origin-center [transform-box:fill-box] motion-safe:animate-[me-blink_0.5s_ease-in-out_6_alternate]"
              />
            </g>
          )}
          {layers.pin && (
            <g
              transform={`translate(${displayPin.x}, ${displayPin.y}) scale(${1.3 / scaleX})`}
              style={{
                transition: "transform 250ms cubic-bezier(0.22, 1, 0.36, 1)",
                pointerEvents: "none",
              }}
            >
              <ellipse cx="0" cy="0" rx="7" ry="2.6" fill="var(--foreground)" opacity="0.22" />
              <circle cx="0" cy="0" r="2.4" fill="var(--brand)" stroke="var(--card)" strokeWidth="1.2" />
              <g filter="url(#fullPinShadow)">
                <path
                  d="M 0 -2 C -2.2 -8.5 -12 -14.5 -12 -24 A 12 12 0 1 1 12 -24 C 12 -14.5 2.2 -8.5 0 -2 Z"
                  fill="var(--brand)"
                  stroke="var(--card)"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
              </g>
              <circle cx="0" cy="-24" r="4.6" fill="var(--card)" />
            </g>
          )}
          {draftPin && (
            // 지도에서 골랐지만 아직 적용하지 않은 위치. 적용하면 이 자리가 중심이 된다
            <g
              transform={`translate(${draftPin.x}, ${draftPin.y}) scale(${1.3 / scaleX})`}
              opacity="0.6"
              style={{ pointerEvents: "none" }}
            >
              <path
                d="M 0 -2 C -2.2 -8.5 -12 -14.5 -12 -24 A 12 12 0 1 1 12 -24 C 12 -14.5 2.2 -8.5 0 -2 Z"
                fill="var(--brand-light)"
                stroke="var(--card)"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <circle cx="0" cy="-24" r="4.6" fill="var(--card)" />
            </g>
          )}
        </svg>
      )}
      {naverFailed && (
        <span
          role="status"
          className={cn(
            "absolute z-20 left-3 top-[88px] app:top-[calc(var(--edge)*2+var(--ctrl-h)+var(--safe-top))] md:top-3 md:left-[364px] side:left-[calc(clamp(340px,28%,400px)+2.5rem)] px-3 py-1.5 rounded-full bg-white/95 border border-input shadow-md text-[13px] font-bold text-muted-foreground",
            // 넓은 화면 웹에서 범례가 왼쪽 위에 뜨면 그 아래로 내린다
            layers.stores && "side:top-[68px]",
          )}
        >
          네이버지도를 불러오지 못해 간단한 지도로 보여 줘요
        </span>
      )}
      {layers.stores && (
        // 넓은 화면 웹: 범례는 지도 왼쪽 위(사이드 패널 바로 오른쪽). 패널과 같은 폭의 레일에 붙여
        // 패널을 접고 펼 때 같은 움직임(transform·300ms)으로 따라간다 (SCRUM-360)
        <div
          className={cn(
            "pointer-events-none absolute inset-y-0 left-0 z-20 hidden w-[clamp(340px,28%,400px)] side:block side:transition-transform side:duration-300 side:ease-out motion-reduce:transition-none",
            "side:group-has-[[data-side-collapsed]]/explore:-translate-x-full",
          )}
        >
          {/* 범례는 위쪽 버튼 줄(초기화·매장 목록)에 맞춘다 */}
          <div className="absolute top-3 left-full ml-3 flex w-max flex-col items-start gap-2">{storeLegend(true)}</div>
        </div>
      )}
      {layers.stores && (
        <>
          {/* 왼쪽 위는 시작 선택 패널 자리다. 모바일은 패널이 가로로 꽉 차므로 그 아래에 둔다 */}
          <div
            className={cn(
              "absolute right-3 top-[88px] md:top-3 z-20 flex items-center gap-2",
              // 앱: 초기화는 펼친 조건 카드 안으로, 매장 목록은 분석 결과 탭으로 옮겨 지도 위에 두지 않는다
              "sheet:hidden",
            )}
          >
            <button
              type="button"
              onClick={onReset}
              className="inline-flex min-h-11 items-center gap-1.5 px-4 rounded-full bg-white/95 border border-input shadow-md text-sm font-bold text-foreground hover:bg-background"
            >
              <RotateCcw className="size-4 text-brand" />
              초기화
            </button>
            <button
              type="button"
              onClick={() => setListOpen((e) => !e)}
              // 앱에서는 분석 결과 창의 `매장 목록` 탭으로 옮긴다
              className={`inline-flex min-h-11 items-center gap-1.5 px-4 rounded-full border shadow-md text-sm font-bold transition sheet:hidden ${listOpen ? "bg-foreground text-white border-foreground" : "bg-white/95 text-foreground border-input hover:bg-background"}`}
            >
              <List className="size-4" />
              매장 목록 ({listedActive.length})
            </button>
          </div>
          {listOpen && (
            <div
              className={cn(
                "absolute top-[136px] md:top-16 right-3 z-20 flex w-80 max-w-[calc(100%-24px)] max-h-[70%] flex-col overflow-hidden rounded-3xl border border-border bg-card shadow-lifted md:w-96",
                "sheet:hidden",
              )}
            >
              <div className="flex items-center justify-between border-b border-border bg-secondary px-5 py-3.5">
                <span className="text-base font-extrabold text-foreground">
                  {area === "dong" ? `${dongLabel} 안` : "반경 안"} 영업 매장{" "}
                  <span className="text-primary tabular-nums">{listedActive.length}곳</span>
                </span>
                <button
                  type="button"
                  onClick={() => setListOpen(false)}
                  aria-label="매장 목록 닫기"
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-ink-500 hover:bg-card"
                >
                  <X className="size-5" aria-hidden="true" />
                </button>
              </div>
              {storeRows}
            </div>
          )}
        </>
      )}
      {/* 아래쪽: 모바일은 GPS 버튼을 분석 창 바로 위에, PC는 분석 창을 왼쪽·범례와 GPS 버튼을 오른쪽에 둔다 (SCRUM-219) */}
      {/* 앱에서는 떠 있는 하단 탭바 위로 올린다 (SCRUM-238) */}
      <div
        className={cn(
          "pointer-events-none absolute inset-x-2.5 bottom-2.5 z-20 flex flex-col items-end gap-2 md:inset-x-4 md:bottom-4 md:flex-row md:items-end md:justify-between",
          // 앱: 현위치 버튼은 하단 분석창 오른쪽 위에 붙인다. 창을 끌어 올리고 내리면 창 높이(--entry-sheet-h)를 따라 움직이고,
          // 분석 결과가 화면 위쪽까지 펼쳐진 동안에는 위쪽 버튼과 겹치므로 숨긴다 (SCRUM-238 비교안)
          appMode
            ? "app:inset-x-edge app:bottom-[calc(var(--entry-sheet-h,var(--tabbar-space))+0.75rem)] app:group-has-[[data-entry-full]]/explore:hidden"
            : // 좁은 웹: 하단 시트 바로 위에 붙인다 (시트가 지도 아래에 깔린다)
              "sheet:bottom-[calc(var(--entry-sheet-h,0px)+0.75rem)] sheet:group-has-[[data-entry-full]]/explore:hidden",
          // 앱: 지도 위 버튼도 자기 층에 둔다 (지도와 함께 다시 그려지며 깜빡이지 않게)
          "app:will-change-transform",
        )}
      >
        <div className="flex w-full flex-col items-end gap-2 md:order-2 md:ml-auto md:w-auto md:flex-1">
          {locateError && (
            <p
              role="alert"
              className="pointer-events-auto flex max-w-72 items-start gap-1 rounded-2xl border border-input bg-white/95 py-1 pr-1 pl-3 text-sm text-destructive shadow-md"
            >
              <span className="py-2">{locateError}</span>
              {onDismissLocateError && (
                <button
                  type="button"
                  onClick={onDismissLocateError}
                  aria-label="위치 안내 닫기"
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-ink-500 hover:bg-background"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              )}
            </p>
          )}
          {layers.stores && !mapData.loading && (mapData.error || mapData.list?.truncated) && (
            // 매장 조회 상태: 오류(다시 시도) · 영업 매장이 한도를 넘어 가까운 순으로만 보이는 경우. 불러오는 중은 화면 전체를 덮는다(아래)
            <p
              role={mapData.error ? "alert" : "status"}
              className={cn(
                "pointer-events-auto flex max-w-72 items-center gap-1 rounded-2xl border border-input bg-white/95 py-1 pl-3 text-sm shadow-md",
                mapData.error ? "pr-1 text-destructive" : "pr-3 text-ink-600",
              )}
            >
              {mapData.error ? (
                <>
                  <span className="py-2">매장을 불러오지 못했어요.</span>
                  <button
                    type="button"
                    onClick={mapData.retry}
                    className="min-h-11 shrink-0 rounded-full px-3 font-bold text-primary hover:bg-background"
                  >
                    다시 시도
                  </button>
                </>
              ) : (
                <span className="py-2">
                  영업 {mapData.list?.total.toLocaleString("ko-KR")}곳 중 가까운{" "}
                  {mapData.list?.returned.toLocaleString("ko-KR")}
                  곳만 보여요
                </span>
              )}
            </p>
          )}
          {/* 좁은 화면·앱: 범례는 가운데, GPS 버튼은 오른쪽. 세 칸으로 나눠 범례가 버튼과 겹치지 않게 한다 (SCRUM-360) */}
          <div className="grid w-full grid-cols-[1fr_auto_1fr] items-end gap-2">
            {layers.stores && (
              // 좁은 화면·앱: 아래 가운데(GPS 버튼과 같은 줄). 넓은 화면 웹은 지도 왼쪽 위에 따로 둔다
              <div className="col-start-2 flex flex-col items-center gap-1.5 side:hidden">{storeLegend(false)}</div>
            )}
            {onLocate && (
              <button
                type="button"
                onClick={onLocate}
                disabled={locating}
                data-coach="explore-locate"
                aria-label={locating ? "현재 위치 찾는 중" : "현재 위치로 이동"}
                title="현재 위치로 이동"
                className="pointer-events-auto col-start-3 inline-flex size-12 shrink-0 items-center justify-center justify-self-end rounded-full border border-input bg-white/95 text-primary shadow-md transition-colors hover:bg-background disabled:cursor-wait relative app:size-10 app:border-border app:bg-white app:backdrop-blur-none app:shadow-float app:after:absolute app:after:-inset-0.5 app:after:content-['']"
              >
                <LocateFixed
                  className={cn("size-5 app:size-[18px]", locating && "motion-safe:animate-pulse")}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>
        </div>
        {/* 앱은 아래 요약 창 대신 하단 분석창의 결과 화면에 그린다 (SCRUM-238 비교안) */}
        {/* 넓은 화면은 왼쪽 사이드 패널(resultSlot)에, 앱은 하단 분석창에 그린다. 그 밖(좁은 웹)만 떠 있는 요약 창 */}
        {layers.summary && !inApp && !resultSlot && (
          <div
            key={summaryKey}
            className="pointer-events-auto w-full md:w-[440px] md:max-w-[calc(100%-5rem)] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-4 motion-safe:duration-300"
          >
            <div className="overflow-hidden rounded-3xl border border-border bg-card shadow-lifted">
              <button
                type="button"
                onClick={() => {
                  if (!summaryOpen) onSummaryExpand?.();
                  setSummaryOpen(!summaryOpen);
                }}
                aria-expanded={summaryOpen}
                className="flex w-full items-center justify-between gap-3 border-b border-border bg-secondary px-5 py-4 text-left"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-baseline gap-x-2 text-lg font-extrabold text-foreground">
                    {neighborhood.shortName} · {categoriesTitle} 상권 요약
                    <span className="text-sm font-bold text-primary tabular-nums">
                      영업 <ValueSlot text={activeText(stats, mapData.loading)} />
                    </span>
                  </p>
                  <p className="mt-0.5 text-sm text-ink-500">
                    {area === "dong" ? `${dongLabel} 기준` : `반경 ${radiusLabel} 기준`}
                  </p>
                </div>
                {summaryOpen ? (
                  <ChevronDown className="size-5 shrink-0 text-ink-500" aria-hidden="true" />
                ) : (
                  <ChevronUp className="size-5 shrink-0 text-ink-500" aria-hidden="true" />
                )}
              </button>
              {summaryOpen && summaryBody}
            </div>
          </div>
        )}
      </div>
      <StoreInfoDialog
        store={selectedStore}
        radiusM={radiusM}
        onClose={() => selectStore(null)}
        onCenterHere={
          pinMovable
            ? (store) => {
                selectStore(null);
                onMovePin({ x: store.x, y: store.y });
              }
            : undefined
        }
      />
      {!inApp &&
        layers.summary &&
        resultSlot &&
        createPortal(
          // 넓은 화면: 사이드 패널의 분석하기 아래에 상권 요약을 이어 그린다
          <section
            key={summaryKey}
            aria-label="상권 요약"
            className="border-t border-border motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-300"
          >
            <div className="bg-secondary px-5 py-4">
              <h2 className="flex flex-wrap items-baseline gap-x-2 text-lg font-extrabold text-foreground">
                {neighborhood.shortName} · {categoriesTitle} 상권 요약
                <span className="text-sm font-bold text-primary tabular-nums">
                  영업 <ValueSlot text={activeText(stats, mapData.loading)} />
                </span>
              </h2>
              <p className="mt-0.5 text-sm text-ink-500">
                {area === "dong" ? `${dongLabel} 기준` : `반경 ${radiusLabel} 기준`}
              </p>
            </div>
            {summaryBody}
          </section>,
          resultSlot,
        )}
      {inApp &&
        layers.summary &&
        resultSlot &&
        createPortal(
          // 앱: 지도 위 다른 창과 같은 배율로 줄인다
          <div className="sheet:[zoom:0.85]">
            {appTabs}
            {/* 두 탭의 창 크기를 같게: 상권 요약이 높이를 정하고, 매장 목록은 그 자리 위에 겹쳐 안에서 스크롤한다 */}
            {/* 탭을 바꾸면 요약(차트 포함)이 먼저 흐려지며 사라지고(0.15초), 다 사라진 뒤 매장 목록이 떠오른다. 반대로도 같다.
                나타나는 쪽은 사라지는 시간만큼 기다렸다 시작해 두 층이 겹쳐 비치지 않는다 */}
            <div className="relative">
              <div
                inert={summaryView === "stores" || undefined}
                aria-hidden={summaryView === "stores" || undefined}
                className={cn(
                  "transition-[opacity,visibility,translate] ease-out",
                  summaryView === "stores"
                    ? "invisible -translate-x-2 opacity-0 duration-150"
                    : "visible translate-x-0 opacity-100 delay-150 duration-200",
                )}
              >
                {summaryBody}
              </div>
              <div
                inert={summaryView !== "stores" || undefined}
                aria-hidden={summaryView !== "stores" || undefined}
                className={cn(
                  "absolute inset-0 overflow-y-auto bg-card transition-[opacity,visibility,translate] ease-out",
                  summaryView === "stores"
                    ? "visible translate-x-0 opacity-100 delay-150 duration-200"
                    : "invisible translate-x-2 opacity-0 duration-150",
                )}
              >
                {appStores}
              </div>
            </div>
          </div>,
          resultSlot,
        )}
      {confirmDialog}
    </div>
  );
}
