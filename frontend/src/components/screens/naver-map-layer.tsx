"use client";

import { AnimatePresence, motion } from "motion/react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PressRing } from "@/components/screens/press-ring";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import { APP_MODE_ATTRIBUTE } from "@/lib/app-mode";
import { PIN_PATH } from "@/lib/pin-cursor";
import {
  boundaryBounds,
  easeInOutCubic,
  lerpRing,
  mainRing,
  radialCircle,
  resampleRing,
  zoomToFit,
  type DongBoundary,
  type LatLngPoint,
} from "@/lib/dong-boundary";
import { recallTabValue, stashTabValue } from "@/lib/tab-state";
import { cn } from "@/lib/utils";
import { latLngToMapPoint, mapPointToLatLng, type LatLng } from "@/lib/mock/startup/geo";
import type { Point, RadiusM, Store } from "@/lib/mock/startup/types";
import {
  cssToken,
  loadNaverMaps,
  onNaverAuthFailure,
  ZOOM_FOR_RADIUS,
  type NaverMapsNS,
  type NCircle,
  type NLatLng,
  type NListener,
  type NMap,
  type NMarker,
  type NPolygon,
} from "@/lib/naver-map";
import {
  closedIconHtml,
  clusterBubbleHtml,
  myLocationHtml,
  planStoreMarkers,
  shouldListCluster,
  storeIconHtml,
  storeLabelHtml,
  zoomAfterClusterClick,
} from "@/lib/store-markers";

/** 다른 탭에 다녀와도 지도의 보던 위치·배율을 남긴다(SCRUM-379). 핀·반경이 그대로일 때만 쓴다 */
const CAMERA_KEY = "explore.camera";
type SavedCamera = { pin: string; lat: number; lng: number; zoom: number; fitKey: string };
const cameraPin = (pin: LatLng, radiusM: number) => `${pin.lat.toFixed(6)},${pin.lng.toFixed(6)},${radiusM}`;

export type MapLayerStore = Store & { inside: boolean };

/** 이만큼 누르고 있으면 길게 누르기로 본다. 화면이 `longPressMs` 로 바꿀 수 있다(행정동 탭은 더 길게) */
const LONG_PRESS_MS = 450;
/** 누르고 이 시간(ms)이 지나서야 진행 링을 보여 준다. 그냥 누르는 클릭에는 링이 번쩍이지 않게 한다 */
const PRESS_RING_DELAY_MS = 80;
/** 누른 채로 이만큼(px) 넘게 움직이면 길게 누르기를 취소하고 지도 이동으로 본다 */
const PRESS_SLOP_PX = 8;
/** 마커에서 시작한 누르기를 가려내는 시간(ms) */
const MARKER_PRESS_GUARD_MS = 120;

const DRAFT_PIN = `<div aria-hidden="true" style="transform:translate(-50%,-100%);opacity:.6"><svg width="30" height="38" viewBox="-15 -38 30 38"><path d="${PIN_PATH}" class="fill-brand-light stroke-card" stroke-width="2"/><circle cy="-25" r="5" class="fill-card"/></svg></div>`;

const CENTER_PIN = `<div aria-hidden="true" style="transform:translate(-50%,-100%)"><svg width="30" height="38" viewBox="-15 -38 30 38"><path d="${PIN_PATH}" class="fill-brand stroke-card" stroke-width="2"/><circle cy="-25" r="5" class="fill-card"/></svg></div>`;

type Props = {
  clientId: string;
  /** 목업 지도 가운데에 해당하는 동네 기준점 */
  origin: LatLng;
  pinCenter: Point;
  radiusM: RadiusM;
  /** 중심 핀을 그릴지. 시작 선택 패널에서 위치를 고르기 전에는 false */
  showPin?: boolean;
  /** 반경 원을 그릴지. 반경을 고르기 전에는 false */
  showRadius?: boolean;
  /** 지도에서 골랐지만 아직 적용하지 않은 위치. 흐린 핀으로 그린다 */
  draftPin?: Point | null;
  stores: readonly MapLayerStore[];
  selectedStoreId: string | null;
  /** 지도를 누른 지점(목업 좌표) */
  onPressMap: (point: Point) => void;
  /** 지도를 길게 누른 지점(목업 좌표) */
  onLongPressMap?: (point: Point) => void;
  /** 길게 누르기로 고르기까지의 시간(ms). 진행 링은 이 시간에 맞춰 다 찬다. 없으면 LONG_PRESS_MS */
  longPressMs?: number;
  /**
   * 길게 누르기가 시작돼 진행 링이 보일 때 그 지점(실제 위경도). 고르기 전에 미리 받아 둘 자료(행정동 경계 등)를 부른다
   */
  onLongPressStart?: (point: { lat: number; lng: number }) => void;
  /** 묶이지 않은 매장(영업·폐업, 반경 안팎 모두)을 누름. 화면이 매장 정보 창을 띄운다 */
  onSelectStore: (storeId: string) => void;
  /** 스크립트 로드·인증 실패. 화면은 예시 지도로 돌아간다 */
  onLoadError: () => void;
  /** 지도에서 위치를 고르는 중에 쓸 CSS cursor 값(lib/pin-cursor). 없으면 네이버지도 기본 손 모양 (SCRUM-219) */
  cursor?: string | null;
  /**
   * 앱 GPS 버튼: key 가 바뀌면 보던 배율에서 확대하며 그 위치로 부드럽게 옮긴다.
   * 같은 그리기에서 동이 바뀌어도 바로 옮기지(setCenter) 않고 이 움직임으로 대신한다
   */
  flyTo?: FlyTo | null;
  /** 지도에 표시할 집계 범위. radius 면 반경 원, dong 이면 행정동 경계(boundary)를 그린다 */
  area?: MapArea;
  /** 행정동 경계. 없으면 행정동 범위에서도 경계를 그리지 않는다 */
  boundary?: DongBoundary | null;
  /** GPS 버튼으로 찾은 내 위치(실제 위경도). key 가 바뀌면 깜빡임을 처음부터 다시 보여 준다 */
  myLocation?: MyLocation | null;
};

export type FlyTo = { key: number; lat: number; lng: number };
export type MapArea = "radius" | "dong";
/** 내 위치. 위경도는 기기가 준 실제 값이고, point 는 예시 지도(그림 지도) 좌표다. 예시 상권 밖이면 null */
export type MyLocation = { key: number; lat: number; lng: number; point: Point | null };

/** 반경 원 ↔ 행정동 경계 전환과 지도 이동에 걸리는 시간(ms) */
const MORPH_DURATION_MS = 700;

/** 마우스를 올린 마커를 다른 마커·핀보다 위로 올리는 z-index */
const HOVER_Z_INDEX = 1000;

/** GPS 버튼으로 옮길 때 움직이는 시간(ms) */
const FLY_DURATION_MS = 900;
/** GPS 버튼으로 옮길 때 이 배율보다 더 확대하지 않는다 (상호명이 보이는 단계) */
const FLY_MAX_ZOOM = 18;

/** 마커 한 개가 그릴 모양 */
type MarkerLook = {
  content: string;
  zIndex: number;
  clickable: boolean;
  title: string;
  lat: number;
  lng: number;
  /** 눌렀을 때 할 일 */
  onClick: () => void;
};

/**
 * 지금 지도에 올린 매장 마커 하나. 같은 매장(key)의 마커는 지우지 않고 모양만 바꿔 쓴다.
 * 지우고 새로 만들면 새 마커가 다음 프레임에 그려지는 사이 한 번 비어 보여 깜빡인다
 */
type StoreMarker = { marker: NMarker; listeners: NListener[]; state: { look: MarkerLook; hovered: boolean } };

/** 마지막으로 매장을 그린 조건. 같으면 다시 계산하지 않는다 (같은 배율에서 지도만 끈 경우) */
type DrawnState = {
  zoom: number;
  stores: readonly MapLayerStore[];
  selectedStoreId: string | null;
  origin: LatLng;
  /** 앱: 화면이 이 칸을 넘어 움직였을 때만 다시 그린다 (아래 VIEW_STEP) */
  view: string;
};

/**
 * 앱(웹뷰): 화면 밖 매장은 마커를 만들지 않는다. 화면 크기의 이 비율만큼 바깥까지는 미리 그려
 * 한 화면 넘게 끌기 전에는 빈 곳이 보이지 않게 한다. 화면이 VIEW_STEP(화면 크기 비율)보다 덜 움직이면 다시 계산하지 않는다
 */
const VIEW_MARGIN = 1;
const VIEW_STEP = 0.5;
/** 마커를 눌러 확대할 때 이 시간(ms) 안에 멈춤(idle)이 오지 않으면 끝난 것으로 본다 */
const MOVE_FALLBACK_MS = 1500;
/** 마커를 누른 직후 이 시간(ms) 안에 오는 지도 click 은 마커를 누른 것이므로 무시한다 (핀이 옮겨 가지 않게) */
const MARKER_CLICK_GUARD_MS = 400;

/** 목업 상권 지도(S02)의 네이버지도 배경. 목업 좌표를 위경도로 바꿔 반경 원·중심 핀·매장 점을 그린다 */
export function NaverMapLayer({
  clientId,
  origin,
  pinCenter,
  radiusM,
  showPin = true,
  showRadius = true,
  draftPin = null,
  stores,
  selectedStoreId,
  onPressMap,
  onLongPressMap,
  longPressMs = LONG_PRESS_MS,
  onLongPressStart,
  onSelectStore,
  onLoadError,
  cursor = null,
  flyTo = null,
  myLocation = null,
  area = "radius",
  boundary = null,
}: Props) {
  const element = useRef<HTMLDivElement>(null);
  const naver = useRef<{ maps: NaverMapsNS; map: NMap; circle: NCircle; pin: NMarker } | null>(null);
  const storeMarkers = useRef(new Map<string, StoreMarker>());
  const drawn = useRef<DrawnState | null>(null);
  /** 마지막으로 마커를 누른 때. 같은 누르기로 따라오는 지도 click 을 걸러 낸다 */
  const markerClickAt = useRef(0);
  /** 마지막으로 마커를 누르기 시작한 때. 마커 위에서 시작한 길게 누르기는 반경을 옮기지 않는다 */
  const markerDownAt = useRef(0);
  /** 길게 누르는 중인 지점(지도 영역 안 좌표). 진행 링을 그린다 */
  const [press, setPress] = useState<{ x: number; y: number; id: number; duration: number } | null>(null);
  /** 최대 확대에도 풀리지 않는 묶음(같은 건물 등)의 매장 목록 창 */
  const [groupList, setGroupList] = useState<MapLayerStore[] | null>(null);
  /** 길게 누르기가 끝난 자리. 링이 퍼지며 사라지는 마무리 효과를 잠깐 그린다 */
  const [burst, setBurst] = useState<{ x: number; y: number } | null>(null);
  /** 지도에서 마커를 눌러 고른 매장. 이미 보이는 곳이라 목록에서 고를 때처럼 지도를 옮기지 않는다 */
  const pickedOnMap = useRef<string | null>(null);
  /**
   * 마커를 눌러 확대·이동하는 중인지. 움직이는 동안에는 마커를 다시 그리지 않고 화면(React)도 바꾸지 않는다.
   * 움직임 중간에 마커를 갈아 끼우거나 분석창을 다시 그리면 그 사이 프레임이 밀려 끊기고 깜빡인다.
   * 멈추면(idle) 한 번에 그리고, 미뤄 둔 매장 고르기(pendingSelect)를 반영한다
   */
  const moving = useRef(false);
  const moveTimer = useRef<number | null>(null);
  const pendingSelect = useRef<string | null>(null);
  const finishMoveRef = useRef<() => void>(() => {});
  const draftMarker = useRef<NMarker | null>(null);
  const meMarker = useRef<NMarker | null>(null);
  const dongPolygons = useRef<NPolygon[]>([]);
  /** 지도를 다 만들었는지. 그 전에 바뀐 경계·내 위치도 만든 뒤에 그리도록 효과를 다시 돌린다 */
  const [ready, setReady] = useState(0);
  /** 마지막으로 화면을 맞춘 범위. 탭을 바꿀 때만 지도를 옮긴다 */
  const fittedArea = useRef<string>("");
  const latest = useRef({
    origin,
    pinCenter,
    radiusM,
    showPin,
    showRadius,
    stores,
    selectedStoreId,
    onPressMap,
    onLongPressMap,
    longPressMs,
    onLongPressStart,
    onSelectStore,
    onLoadError,
    flyTo,
    boundary,
  });
  useLayoutEffect(() => {
    latest.current = {
      origin,
      pinCenter,
      radiusM,
      showPin,
      showRadius,
      stores,
      selectedStoreId,
      onPressMap,
      onLongPressMap,
      longPressMs,
      onLongPressStart,
      onSelectStore,
      onLoadError,
      flyTo,
      boundary,
    };
  });

  const broken = useRef(false);

  /** 인증 실패 등으로 지도 호출이 예외를 던지면 페이지 오류 화면 대신 예시 지도로 바꾼다 (SCRUM-106과 같은 방식) */
  const fail = useCallback(() => {
    if (broken.current) return;
    broken.current = true;
    naver.current = null;
    storeMarkers.current = new Map();
    drawn.current = null;
    latest.current.onLoadError();
  }, []);

  const guard = useCallback(
    (action: () => void) => {
      if (broken.current) return;
      try {
        action();
      } catch {
        fail();
      }
    },
    [fail],
  );

  /**
   * 확대 수준에 따라 매장을 다시 그린다 (SCRUM-106). 묶음·상호명·점 배치는 planStoreMarkers 가 정한다.
   * 폐업 매장은 회색 점으로만 둔다.
   *
   * 지도를 끌거나 매장을 고를 때 끊기지 않게 (앱 지도 최적화):
   * - 배율·매장·고른 매장·동이 그대로면 아무것도 하지 않는다. 묶음은 지도 전체 좌표로 나누므로 끌기만 해서는 바뀌지 않는다.
   * - 같은 매장·묶음의 마커는 지우지 않고 바뀐 모양만 고친다(setIcon 등). 지우고 새로 만들면 한 프레임 비어 보여 깜빡인다.
   * - 앱: 화면(+한 화면 여유) 밖 매장은 그리지 않고, 화면이 반 화면 넘게 움직였을 때만 다시 계산한다.
   */
  const drawStores = useCallback(
    () =>
      guard(() => {
        const ctx = naver.current;
        if (!ctx || moving.current) return;
        const { origin: o, stores: list, selectedStoreId: selectedId } = latest.current;
        const { maps, map } = ctx;
        const zoom = map.getZoom();
        const projection = map.getProjection();
        const app = document.documentElement.hasAttribute(APP_MODE_ATTRIBUTE);
        // 앱: 지금 화면(+여유) 안에 있는 매장만 그린다
        let visible: (x: number, y: number) => boolean = () => true;
        let view = "";
        if (app) {
          const center = projection.fromCoordToOffset(map.getCenter());
          const { width, height } = map.getSize();
          const halfW = width * (0.5 + VIEW_MARGIN);
          const halfH = height * (0.5 + VIEW_MARGIN);
          visible = (x, y) => Math.abs(x - center.x) <= halfW && Math.abs(y - center.y) <= halfH;
          view = `${Math.round(center.x / (width * VIEW_STEP))},${Math.round(center.y / (height * VIEW_STEP))}`;
        }
        const last = drawn.current;
        if (
          last &&
          last.zoom === zoom &&
          last.stores === list &&
          last.selectedStoreId === selectedId &&
          last.origin === o &&
          last.view === view
        ) {
          return;
        }
        drawn.current = { zoom, stores: list, selectedStoreId: selectedId, origin: o, view };
        const previous = storeMarkers.current;
        const next = new Map<string, StoreMarker>();

        /**
         * key 의 마커가 이미 있으면 바뀐 것만 고쳐 쓰고(setIcon 등), 없으면 만든다.
         * 클릭 처리는 마커마다 한 번만 붙이고, 누를 때 지금 모양(look)의 onClick 을 부른다
         */
        const place = (key: string, look: MarkerLook) => {
          if (next.has(key)) return;
          const kept = previous.get(key);
          if (kept) {
            previous.delete(key);
            const was = kept.state.look;
            if (was.content !== look.content)
              kept.marker.setIcon({ content: look.content, anchor: new maps.Point(0, 0) });
            if (was.zIndex !== look.zIndex && !kept.state.hovered) kept.marker.setZIndex(look.zIndex);
            if (was.clickable !== look.clickable) kept.marker.setClickable(look.clickable);
            if (was.title !== look.title) kept.marker.setTitle(look.title);
            if (was.lat !== look.lat || was.lng !== look.lng)
              kept.marker.setPosition(new maps.LatLng(look.lat, look.lng));
            kept.state.look = look;
            next.set(key, kept);
            return;
          }
          const marker = new maps.Marker({
            map,
            position: new maps.LatLng(look.lat, look.lng),
            icon: { content: look.content, anchor: new maps.Point(0, 0) },
            title: look.title || undefined,
            zIndex: look.zIndex,
            clickable: look.clickable,
          });
          const state = { look, hovered: false };
          const listeners = [
            maps.Event.addListener(marker, "mousedown", () => {
              markerDownAt.current = performance.now();
            }),
            maps.Event.addListener(marker, "touchstart", () => {
              markerDownAt.current = performance.now();
            }),
            maps.Event.addListener(marker, "click", () => {
              markerClickAt.current = performance.now();
              state.look.onClick();
            }),
            // 마우스를 올린 마커는 겹친 다른 마커·말풍선보다 위로 올라온다. 내리면 원래 순서로 돌아간다
            maps.Event.addListener(marker, "mouseover", () => {
              state.hovered = true;
              marker.setZIndex(HOVER_Z_INDEX);
            }),
            maps.Event.addListener(marker, "mouseout", () => {
              state.hovered = false;
              marker.setZIndex(state.look.zIndex);
            }),
          ];
          next.set(key, { marker, listeners, state });
        };
        type Placed = { store: MapLayerStore; lat: number; lng: number };
        const points = list
          .map((store) => {
            const at = mapPointToLatLng(store, o);
            const offset = projection.fromCoordToOffset(new maps.LatLng(at.lat, at.lng));
            const item: Placed = { store, lat: at.lat, lng: at.lng };
            const group =
              store.status === "closed_1y"
                ? ("closed" as const)
                : store.inside
                  ? ("inside" as const)
                  : ("outside" as const);
            return { x: offset.x, y: offset.y, item, group };
          })
          // 고른 매장은 화면 밖이어도 남긴다 (목록에서 고르면 그쪽으로 옮겨 가므로)
          .filter((p) => p.item.store.id === selectedId || visible(p.x, p.y));
        const plans = planStoreMarkers(
          points,
          zoom,
          (p) => (p.store.status === "active" ? p.store.name : ""),
          (p) => p.store.id === selectedId,
          app,
        );

        // 그 자리로 확대하며 옮겨 간다. 움직이는 동안은 다시 그리지 않고, 고를 매장(selectId)은 멈춘 뒤 고른다.
        // 멈춤(idle)이 오지 않는 경우(이미 그 자리·배율)를 위해 잠시 뒤에는 움직임이 끝난 것으로 본다
        const zoomTo =
          (lat: number, lng: number, nextZoom: (zoom: number) => number, selectId: string | null = null) =>
          () =>
            guard(() => {
              pendingSelect.current = selectId;
              moving.current = true;
              if (moveTimer.current !== null) window.clearTimeout(moveTimer.current);
              moveTimer.current = window.setTimeout(() => finishMoveRef.current(), MOVE_FALLBACK_MS);
              const target = new maps.LatLng(lat, lng);
              // 움직임 줄이기 설정이면 날아가지 않고 바로 옮긴다
              if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
                map.setCenter(target);
                map.setZoom(nextZoom(map.getZoom()));
              } else {
                map.morph(target, nextZoom(map.getZoom()));
              }
            });

        for (const plan of plans) {
          const inside = plan.group === "inside";
          if (plan.kind === "cluster") {
            const { items } = plan;
            const lat = items.reduce((sum, p) => sum + p.lat, 0) / items.length;
            const lng = items.reduce((sum, p) => sum + p.lng, 0) / items.length;
            const ids = items.map((p) => p.store.id).join(",");
            // 묶음 원을 누르면 그 자리로 확대해 묶음을 풀어 본다
            place(`cluster|${plan.group}|${ids}`, {
              content: clusterBubbleHtml(items.length, plan.group, app),
              zIndex: inside ? 40 : plan.group === "closed" ? 18 : 20,
              clickable: true,
              title:
                plan.group === "closed"
                  ? `1년 내 폐업 ${items.length}곳. 눌러서 확대`
                  : `매장 ${items.length}곳. 눌러서 확대`,
              lat,
              lng,
              // 더 확대해도 풀리지 않는 묶음(같은 건물 등)은 확대 대신 목록 창으로 보여 준다
              onClick: shouldListCluster(zoom, items)
                ? () => setGroupList(items.map((p) => p.store))
                : zoomTo(lat, lng, zoomAfterClusterClick),
            });
            continue;
          }

          const { store, lat, lng } = plan.item;
          const selected = store.id === selectedId;
          const label = plan.kind === "label" && store.status === "active";
          // 묶이지 않은 매장은 영업·폐업, 반경 안팎 모두 눌러서 정보 창을 연다. 이미 보이는 곳이라 지도는 옮기지 않는다
          const select = () => {
            pickedOnMap.current = store.id;
            latest.current.onSelectStore(store.id);
          };
          const closed = store.status === "closed_1y";
          const content = closed
            ? closedIconHtml({ inside: store.inside, selected, app })
            : label
              ? storeLabelHtml(store, { inside: store.inside, selected, app })
              : storeIconHtml({ inside: store.inside, selected, app });
          place(`store|${store.id}`, {
            content,
            zIndex: selected ? 60 : label ? 50 : closed ? (store.inside ? 25 : 10) : store.inside ? 30 : 15,
            clickable: true,
            title: closed ? "1년 내 폐업한 자리" : label ? "" : store.name,
            lat,
            lng,
            onClick: select,
          });
        }

        // 이번에 쓰지 않은 마커만 지운다. 새 마커가 그려진 뒤(두 프레임 뒤)에 지워 그 사이 비어 보이지 않게 한다
        const stale = [...previous.values()];
        stale.forEach(({ listeners }) => listeners.forEach((listener) => maps.Event.removeListener(listener)));
        if (stale.length > 0) {
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              try {
                stale.forEach(({ marker }) => marker.setMap(null));
              } catch {
                // 그사이 지도가 정리됐으면 지울 것도 없다
              }
            }),
          );
        }
        storeMarkers.current = next;
      }),
    [guard],
  );

  /** 확대·이동이 멈췄다. 마커를 한 번에 다시 그리고, 미뤄 둔 매장 고르기를 반영한다 */
  const finishMove = useCallback(() => {
    if (moveTimer.current !== null) window.clearTimeout(moveTimer.current);
    moveTimer.current = null;
    moving.current = false;
    const id = pendingSelect.current;
    pendingSelect.current = null;
    drawStores();
    if (id) {
      pickedOnMap.current = id;
      latest.current.onSelectStore(id);
    }
  }, [drawStores]);
  useLayoutEffect(() => {
    finishMoveRef.current = finishMove;
  });
  useEffect(
    () => () => {
      if (moveTimer.current !== null) window.clearTimeout(moveTimer.current);
    },
    [],
  );

  useEffect(() => {
    let disposed = false;
    const listeners: NListener[] = [];
    broken.current = false;
    const offAuthFailure = onNaverAuthFailure(() => !disposed && fail());
    loadNaverMaps(clientId)
      .then((maps) =>
        guard(() => {
          if (disposed || !element.current) return;
          const { origin: o, pinCenter: p, radiusM: r } = latest.current;
          const pinAt = mapPointToLatLng(p, o);
          const position = new maps.LatLng(pinAt.lat, pinAt.lng);
          // 글로벌 네비게이션으로 돌아왔고 핀·반경이 그대로면 보던 위치·배율에서 이어 본다 (SCRUM-379)
          const camera = recallTabValue<SavedCamera>(CAMERA_KEY);
          const resume = camera && camera.pin === cameraPin(pinAt, r) ? camera : null;
          if (resume) fittedArea.current = resume.fitKey;
          const map = new maps.Map(element.current, {
            center: resume ? new maps.LatLng(resume.lat, resume.lng) : position,
            zoom: resume ? resume.zoom : ZOOM_FOR_RADIUS[r],
            zoomControl: false,
            scaleControl: false,
            mapDataControl: false,
            // 앱(웹뷰)에서는 지도 아래에 하단 탭바가 떠 있어 NAVER 로고를 가리므로 오른쪽 가운데로 옮긴다 (SCRUM-238)
            ...(document.documentElement.hasAttribute(APP_MODE_ATTRIBUTE) && {
              logoControlOptions: { position: maps.Position.RIGHT_CENTER },
            }),
          });
          const brand = cssToken("--brand");
          const circle = new maps.Circle({
            map,
            center: position,
            radius: r,
            strokeColor: brand,
            strokeOpacity: 0.9,
            strokeWeight: 2,
            strokeStyle: "shortdash",
            fillColor: cssToken("--brand-light"),
            fillOpacity: 0.14,
            clickable: false,
          });
          const pin = new maps.Marker({
            map,
            position,
            icon: { content: CENTER_PIN, anchor: new maps.Point(0, 0) },
            zIndex: 100,
            clickable: false,
          });
          if (!latest.current.showRadius) circle.setMap(null);
          if (!latest.current.showPin) pin.setMap(null);
          naver.current = { maps, map, circle, pin };
          setReady((count) => count + 1);
          // 길게 누르기(마우스 왼쪽 버튼·터치): 누른 채로 LONG_PRESS_MS 가 지나면 그 지점을 고른다.
          // 누른 채로 PRESS_SLOP_PX 넘게 움직이거나 지도를 끌면 취소하고, 마커 위에서 시작한 누르기는 무시한다
          type PressEvent = { coord?: NLatLng; pointerEvent?: MouseEvent | TouchEvent };
          let pressTimer: number | null = null;
          let ringTimer: number | null = null;
          let pressFrom: { x: number; y: number } | null = null;
          let ringAt: { x: number; y: number } | null = null;
          let suppressClick = false;
          const cancelPress = () => {
            if (pressTimer !== null) window.clearTimeout(pressTimer);
            if (ringTimer !== null) window.clearTimeout(ringTimer);
            pressTimer = null;
            ringTimer = null;
            pressFrom = null;
            ringAt = null;
            if (!disposed) setPress(null);
          };
          const clientPoint = (event: PressEvent) => {
            const source = event.pointerEvent;
            if (!source) return null;
            const touch = "touches" in source ? (source.touches[0] ?? source.changedTouches[0]) : source;
            return touch ? { x: touch.clientX, y: touch.clientY } : null;
          };
          const startPress = (event: PressEvent) => {
            cancelPress();
            const coord = event.coord;
            if (!coord || !latest.current.onLongPressMap) return;
            if (event.pointerEvent && "button" in event.pointerEvent && event.pointerEvent.button !== 0) return;
            const startedAt = performance.now();
            const holdMs = latest.current.longPressMs;
            const from = clientPoint(event);
            pressFrom = from;
            ringTimer = window.setTimeout(() => {
              ringTimer = null;
              const box = element.current?.getBoundingClientRect();
              if (disposed || !from || !box || markerDownAt.current >= startedAt - MARKER_PRESS_GUARD_MS) return;
              ringAt = { x: from.x - box.left, y: from.y - box.top };
              // 링은 고르는 순간 정확히 다 차도록 남은 시간 동안 차오른다
              setPress({ ...ringAt, id: startedAt, duration: (holdMs - PRESS_RING_DELAY_MS) / 1000 });
              latest.current.onLongPressStart?.({ lat: coord.lat(), lng: coord.lng() });
            }, PRESS_RING_DELAY_MS);
            pressTimer = window.setTimeout(() => {
              pressTimer = null;
              if (disposed) return;
              setPress(null);
              if (markerDownAt.current >= startedAt - MARKER_PRESS_GUARD_MS) return;
              // 휴대폰에서는 짧게 진동해 골라졌음을 알린다 (지원하지 않는 기기는 무시)
              navigator.vibrate?.(10);
              if (ringAt) {
                setBurst(ringAt);
                window.setTimeout(() => !disposed && setBurst(null), 500);
              }
              suppressClick = true;
              const point = { lat: coord.lat(), lng: coord.lng() };
              latest.current.onLongPressMap?.(latLngToMapPoint(point, latest.current.origin));
            }, holdMs);
          };
          const movePress = (event: PressEvent) => {
            if (pressTimer === null || !pressFrom) return;
            const now = clientPoint(event);
            if (now && Math.hypot(now.x - pressFrom.x, now.y - pressFrom.y) > PRESS_SLOP_PX) cancelPress();
          };
          for (const name of ["mousedown", "touchstart"]) {
            listeners.push(maps.Event.addListener(map, name, startPress));
          }
          for (const name of ["mousemove", "touchmove"]) {
            listeners.push(maps.Event.addListener(map, name, movePress));
          }
          for (const name of ["mouseup", "touchend", "dragstart", "zoom_changed"]) {
            listeners.push(maps.Event.addListener(map, name, cancelPress));
          }
          listeners.push(
            maps.Event.addListener(map, "click", (event) => {
              if (suppressClick) {
                suppressClick = false;
                return;
              }
              // 마커를 누른 것이면 지도를 누른 것으로 보지 않는다 (핀이 매장 자리로 옮겨 가 지도가 다시 그려지지 않게)
              if (performance.now() - markerClickAt.current < MARKER_CLICK_GUARD_MS) return;
              if (event.coord) {
                const point = { lat: event.coord.lat(), lng: event.coord.lng() };
                latest.current.onPressMap(latLngToMapPoint(point, latest.current.origin));
              }
            }),
          );
          // 확대·이동이 끝날 때마다 묶음을 다시 계산한다
          listeners.push(maps.Event.addListener(map, "idle", () => finishMove()));
          drawStores();
        }),
      )
      .catch(() => !disposed && fail());

    return () => {
      disposed = true;
      offAuthFailure();
      const ctx = naver.current;
      if (ctx) {
        try {
          // 글로벌 네비게이션으로 떠나면 보던 위치·배율을 남긴다. 그 밖에는 남기지 않는다
          const { origin: o, pinCenter: p, radiusM: r } = latest.current;
          const center = ctx.map.getCenter();
          stashTabValue(CAMERA_KEY, {
            pin: cameraPin(mapPointToLatLng(p, o), r),
            lat: center.lat(),
            lng: center.lng(),
            zoom: ctx.map.getZoom(),
            fitKey: fittedArea.current,
          } satisfies SavedCamera);
          listeners.forEach((listener) => ctx.maps.Event.removeListener(listener));
          ctx.map.destroy();
        } catch {
          // 고장 난 지도는 정리하지 못해도 화면에는 영향이 없다
        }
      }
      naver.current = null;
      storeMarkers.current = new Map();
      drawn.current = null;
      draftMarker.current = null;
      meMarker.current = null;
      dongPolygons.current = [];
      fittedArea.current = "";
    };
  }, [clientId, drawStores, finishMove, fail, guard]);

  // 동네를 바꾸면 핀 위치로 지도를 옮기고 반경이 들어오게 확대한다.
  // 반경만 바꿀 때는 사용자가 보던 배율과 위치를 그대로 두고 원 크기만 바꾼다(아래 효과)
  // GPS 버튼으로 옮기는 중(같은 그리기에서 flyTo 가 바뀜)이면 아래 효과가 부드럽게 옮기므로 여기서는 건너뛴다
  const flownKey = useRef(flyTo?.key ?? null);
  useEffect(() => {
    const fly = latest.current.flyTo;
    if (fly && fly.key !== flownKey.current) return;
    guard(() => {
      const ctx = naver.current;
      if (!ctx) return;
      const pinAt = mapPointToLatLng(latest.current.pinCenter, origin);
      ctx.map.setCenter(new ctx.maps.LatLng(pinAt.lat, pinAt.lng));
      ctx.map.setZoom(ZOOM_FOR_RADIUS[latest.current.radiusM]);
    });
  }, [origin, guard]);

  // GPS 버튼(웹·앱): 보던 배율에서 한 단계 이상 확대하며 현재 위치로 날아가듯 옮긴다 (반경이 들어오는 배율보다 멀지 않게)
  // 동작 줄이기 설정이면 날지 않고 바로 옮긴다
  useEffect(() => {
    if (!flyTo || flyTo.key === flownKey.current) return;
    flownKey.current = flyTo.key;
    guard(() => {
      const ctx = naver.current;
      if (!ctx) return;
      const zoom = Math.min(FLY_MAX_ZOOM, Math.max(ctx.map.getZoom() + 1, ZOOM_FOR_RADIUS[latest.current.radiusM]));
      const target = new ctx.maps.LatLng(flyTo.lat, flyTo.lng);
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        ctx.map.setCenter(target);
        ctx.map.setZoom(zoom);
        return;
      }
      ctx.map.morph(target, zoom, { duration: FLY_DURATION_MS });
    });
  }, [flyTo, guard]);

  // 핀을 옮기거나 반경을 바꾸면 원과 핀을 다시 놓는다. 지도는 옮기지 않는다
  useEffect(() => {
    guard(() => {
      const ctx = naver.current;
      if (!ctx) return;
      const pinAt = mapPointToLatLng(pinCenter, origin);
      const position = new ctx.maps.LatLng(pinAt.lat, pinAt.lng);
      ctx.circle.setCenter(position);
      ctx.circle.setRadius(radiusM);
      ctx.pin.setPosition(position);
    });
  }, [origin, pinCenter, radiusM, guard]);

  useEffect(() => drawStores(), [stores, selectedStoreId, origin, drawStores]);

  // 지도에서 고른(아직 적용 전) 위치를 흐린 핀으로 보여 준다
  useEffect(() => {
    guard(() => {
      const ctx = naver.current;
      if (!ctx) return;
      draftMarker.current?.setMap(null);
      draftMarker.current = null;
      if (!draftPin) return;
      const at = mapPointToLatLng(draftPin, origin);
      draftMarker.current = new ctx.maps.Marker({
        map: ctx.map,
        position: new ctx.maps.LatLng(at.lat, at.lng),
        icon: { content: DRAFT_PIN, anchor: new ctx.maps.Point(0, 0) },
        zIndex: 90,
        clickable: false,
      });
    });
  }, [draftPin, origin, guard]);

  // GPS 버튼으로 찾은 내 위치. 다시 누를 때마다(key) 새로 그려 깜빡임을 처음부터 보여 준다. 핀(100) 바로 아래 층에 둔다
  useEffect(() => {
    guard(() => {
      const ctx = naver.current;
      if (!ctx) return;
      meMarker.current?.setMap(null);
      meMarker.current = null;
      if (!myLocation) return;
      meMarker.current = new ctx.maps.Marker({
        map: ctx.map,
        position: new ctx.maps.LatLng(myLocation.lat, myLocation.lng),
        icon: { content: myLocationHtml(), anchor: new ctx.maps.Point(0, 0) },
        zIndex: 95,
        clickable: false,
      });
    });
  }, [myLocation, ready, guard]);

  // 목록에서 매장을 고르면 지도를 그 매장 위치로 옮긴다.
  // 지도에서 마커를 눌러 고른 것이면 이미 보이는 곳이라 옮기지 않는다
  useEffect(() => {
    const fromMap = pickedOnMap.current !== null && pickedOnMap.current === selectedStoreId;
    pickedOnMap.current = null;
    if (fromMap) return;
    guard(() => {
      const ctx = naver.current;
      if (!ctx || !selectedStoreId) return;
      const store = latest.current.stores.find((item) => item.id === selectedStoreId);
      if (!store) return;
      const at = mapPointToLatLng(store, origin);
      ctx.map.panTo(new ctx.maps.LatLng(at.lat, at.lng));
    });
  }, [selectedStoreId, origin, guard]);

  // 시작 선택 패널에서 고른 단계에 맞춰 핀과 반경 원을 보이거나 숨긴다
  useEffect(() => {
    guard(() => {
      const ctx = naver.current;
      if (!ctx) return;
      ctx.pin.setMap(showPin ? ctx.map : null);
      ctx.circle.setMap(showRadius && !(area === "dong" && boundary) ? ctx.map : null);
    });
  }, [showPin, showRadius, area, boundary, ready, guard]);

  // 반경 원 ↔ 행정동 경계 전환 애니메이션 (requestAnimationFrame 번호와 그리는 중인 다각형)
  const morphFrame = useRef<number | null>(null);
  const morphPolygon = useRef<NPolygon | null>(null);
  useEffect(
    () => () => {
      if (morphFrame.current !== null) cancelAnimationFrame(morphFrame.current);
    },
    [],
  );

  /**
   * 반경 탭 ↔ 행정동 탭.
   * - 행정동 탭: 반경 원 대신 행정동 경계를 같은 모양(주황 점선·옅은 채움)으로 그리고, 경계가 다 보이게 지도를 옮긴다.
   * - 반경 탭: 경계를 지우고 원을 다시 그리며, 배율은 행정동을 보던 그대로 두고 핀만 가운데로 옮긴다.
   * - 탭을 바꿀 때는 원의 점들이 경계로(또는 경계가 원으로) 중심 방향을 따라 미끄러지며 모양이 바뀌고,
   *   같은 시간 동안 지도도 부드럽게 옮겨 간다. 동작 줄이기면 애니메이션 없이 바로 바꾼다.
   */
  useEffect(() => {
    guard(() => {
      const ctx = naver.current;
      if (!ctx) return;
      const { maps, map } = ctx;
      const style = {
        strokeColor: cssToken("--brand"),
        strokeOpacity: 0.9,
        strokeWeight: 2,
        strokeStyle: "shortdash",
        fillColor: cssToken("--brand-light"),
        fillOpacity: 0.12,
        clickable: false,
      };
      const toLatLngs = (ring: readonly LatLngPoint[]) => ring.map((point) => new maps.LatLng(point.lat, point.lng));

      // 진행 중이던 전환과 지난 경계를 정리한다
      if (morphFrame.current !== null) cancelAnimationFrame(morphFrame.current);
      morphFrame.current = null;
      morphPolygon.current?.setMap(null);
      morphPolygon.current = null;
      dongPolygons.current.forEach((polygon) => polygon.setMap(null));
      dongPolygons.current = [];

      // 그릴 범위가 없으면(지도를 비웠거나 행정동 경계를 기다리는 중) 원도 숨긴다. 이때는 "반경으로 바뀜"이 아니므로
      // 지도를 옮기지 않고 마지막으로 맞춘 범위(fittedArea)도 그대로 둔다. 다시 그릴 때 그 범위에서 이어서 바꾼다
      if (!showRadius) {
        ctx.circle.setMap(null);
        return;
      }
      const showDong = area === "dong" && boundary !== null;
      /** 전환이 끝난 모습: 행정동이면 경계 다각형들, 반경이면 원 */
      const settle = () => {
        if (showDong) {
          ctx.circle.setMap(null);
          dongPolygons.current = boundary.polygons.map(
            (polygon) => new maps.Polygon({ map, paths: polygon.map(toLatLngs), ...style }),
          );
        } else {
          ctx.circle.setMap(showRadius ? map : null);
        }
      };

      // 탭을 바꿨거나 행정동 탭에서 동이 바뀌었을 때만 지도를 옮기고 애니메이션한다
      const fitKey = showDong ? `dong:${boundary.dongCode}` : "radius";
      const changed = fitKey !== fittedArea.current;
      const fromKey = fittedArea.current;
      fittedArea.current = fitKey;
      // 지도를 처음 그릴 때는 옮기지 않는다(행정동 탭에서 다시 그려진 경우만 경계에 맞춘다)
      const firstDraw = fromKey === "";
      if (!changed || (firstDraw && !showDong)) {
        settle();
        return;
      }

      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const pinAt = mapPointToLatLng(latest.current.pinCenter, origin);
      const center = new maps.LatLng(pinAt.lat, pinAt.lng);

      // 지도 옮기기: 행정동은 경계가 아래 분석창에 가리지 않고 다 보이게, 반경은 지금 배율 그대로 핀을 가운데로
      if (showDong) {
        const box = boundaryBounds(boundary);
        const { width, height } = map.getSize();
        const app = document.documentElement.hasAttribute(APP_MODE_ATTRIBUTE);
        const bottom = Math.round(height * (app ? 0.5 : 0.35));
        const zoom = zoomToFit(box, { width: width - 64, height: height - 72 - bottom });
        // 위·아래 여백이 달라 화면 가운데가 아니라 남은 칸의 가운데에 경계가 오도록 중심을 아래로 내린다
        const metersPerPx = (156_543.03392 * Math.cos(pinAt.lat * (Math.PI / 180))) / 2 ** zoom;
        const shiftLat = (((bottom - 72) / 2) * metersPerPx) / 111_320;
        const target = new maps.LatLng((box.south + box.north) / 2 - shiftLat, (box.west + box.east) / 2);
        if (reduce) {
          map.setCenter(target);
          map.setZoom(zoom);
        } else {
          map.morph(target, zoom, { duration: MORPH_DURATION_MS });
        }
      } else {
        // 배율은 바꾸지 않는다(행정동을 보던 배율 그대로). 핀만 가운데로 옮긴다
        const zoom = map.getZoom();
        if (reduce) {
          map.setCenter(center);
          map.setZoom(zoom);
        } else {
          map.morph(center, zoom, { duration: MORPH_DURATION_MS });
        }
      }

      // 모양 바꾸기: 원 ↔ 경계(탭을 바꿀 때만). 행정동끼리 옮길 때는 원을 거치지 않고 새 경계를 바로 그린다.
      // 처음 그릴 때나 경계가 없으면 바로 끝 모습으로
      const dongToDong = showDong && fromKey.startsWith("dong:");
      const morphBoundary = showDong ? boundary : fromKey.startsWith("dong:") ? latest.current.boundary : null;
      if (reduce || dongToDong || !morphBoundary || firstDraw) {
        settle();
        return;
      }
      const ring = resampleRing(mainRing(morphBoundary));
      const circle = radialCircle(ring, pinAt, latest.current.radiusM);
      const from = showDong ? circle : ring;
      const to = showDong ? ring : circle;
      ctx.circle.setMap(null);
      const shape = new maps.Polygon({ map, paths: [toLatLngs(from)], ...style });
      morphPolygon.current = shape;
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / MORPH_DURATION_MS);
        try {
          shape.setPaths([toLatLngs(lerpRing(from, to, easeInOutCubic(t)))]);
        } catch {
          return;
        }
        if (t < 1) {
          morphFrame.current = requestAnimationFrame(step);
          return;
        }
        morphFrame.current = null;
        shape.setMap(null);
        morphPolygon.current = null;
        guard(settle);
      };
      morphFrame.current = requestAnimationFrame(step);
    });
  }, [area, boundary, showRadius, origin, ready, guard]);

  // 네이버지도가 지도 요소의 position 을 relative 로 바꾸므로 위치는 바깥 요소가 잡는다
  return (
    // 지도 SDK 로고·컨트롤의 z-index 가 하단 로그인 창 같은 덮개 위로 올라오지 않게 쌓임 맥락을 가둔다
    // 네이버지도는 내부 요소에 inline cursor(손 모양)를 넣으므로 고르는 중에는 !important 로 덮는다
    // 앱: 지도 영역을 contain:strict 로 가둔다. 지도가 끌리며 안쪽 층이 커지고 작아져도 바깥(분석창·탭바)과의 겹침 계산이
    // 바뀌지 않아, 위에 뜬 창들이 매 프레임 다시 그려지며 깜빡이지 않는다
    <div
      className={cn("absolute inset-0 isolate app:[contain:strict]", cursor && "[&_*]:[cursor:var(--map-cursor)]!")}
      style={cursor ? ({ "--map-cursor": cursor } as CSSProperties) : undefined}
    >
      <div
        ref={element}
        className="size-full"
        role="application"
        aria-label="네이버지도. 지도를 길게 누르면 그 위치로 중심 핀을 옮깁니다"
      />
      <Dialog open={groupList !== null} onOpenChange={(open) => !open && setGroupList(null)}>
        <DialogContent className="max-h-[70dvh] gap-3 overflow-y-auto">
          <DialogHeader>
            <DialogTitle>같은 자리 매장 {groupList?.length ?? 0}곳</DialogTitle>
            <DialogDescription>매장을 누르면 정보를 볼 수 있어요.</DialogDescription>
          </DialogHeader>
          <ul className="flex flex-col gap-1.5">
            {groupList?.map((store) => (
              <li key={store.id}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-line-strong bg-card px-3 py-2.5 text-left text-sm font-bold"
                  onClick={() => {
                    setGroupList(null);
                    pickedOnMap.current = store.id;
                    latest.current.onSelectStore(store.id);
                  }}
                >
                  {store.status === "active" ? (
                    <>
                      <span className="truncate">{store.name}</span>
                      <span className="shrink-0 text-xs font-medium text-ink-500">{store.categoryLabel}</span>
                    </>
                  ) : (
                    <span className="text-ink-500">1년 내 폐업한 자리</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
      <AnimatePresence>
        {press && <PressRing key={press.id} x={press.x} y={press.y} duration={press.duration} />}
      </AnimatePresence>
      {burst && (
        // 다 차면 링이 한 번 퍼지며 사라진다
        <motion.div
          aria-hidden="true"
          // 앱은 차오르는 링(PressRing app:size-28 안의 원, 약 84px)과 같은 크기에서 시작해 손가락 밖으로 퍼진다
          className="pointer-events-none absolute z-10 size-12 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-brand app:size-21"
          style={{ left: burst.x, top: burst.y }}
          initial={{ opacity: 0.7, scale: 1 }}
          animate={{ opacity: 0, scale: 2 }}
          transition={{ duration: 0.45, ease: "easeOut" }}
        />
      )}
    </div>
  );
}
