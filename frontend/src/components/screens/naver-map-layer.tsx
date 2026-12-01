"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";

import { ZOOM_FOR_RADIUS } from "@/components/explore/naver-explore-map";
import { APP_MODE_ATTRIBUTE } from "@/lib/app-mode";
import { PIN_PATH } from "@/lib/pin-cursor";
import { cn } from "@/lib/utils";
import { latLngToMapPoint, mapPointToLatLng, type LatLng } from "@/lib/mock/startup/geo";
import type { Point, RadiusM, Store } from "@/lib/mock/startup/types";
import {
  cssToken,
  loadNaverMaps,
  onNaverAuthFailure,
  type NaverMapsNS,
  type NCircle,
  type NLatLng,
  type NListener,
  type NMap,
  type NMarker,
} from "@/lib/naver-map";
import {
  closedDotHtml,
  clusterBubbleHtml,
  planStoreMarkers,
  storeDotHtml,
  storeLabelHtml,
  zoomAfterClusterClick,
  zoomAfterDotClick,
} from "@/lib/store-markers";

export type MapLayerStore = Store & { inside: boolean };
type ActiveLayerStore = Extract<Store, { status: "active" }> & { inside: boolean };

/** 이만큼 누르고 있으면 길게 누르기로 본다 */
const LONG_PRESS_MS = 550;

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
  /** 반경 안 영업 매장을 누름 */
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
};

export type FlyTo = { key: number; lat: number; lng: number };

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
type StoreMarker = { marker: NMarker; listener: NListener; state: { look: MarkerLook } };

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
/**
 * 앱: 1년 내 폐업 점은 상호명이 보이는 배율(16)부터 그린다. 15배율에서 회색 점 100여 개가 한꺼번에 생겨
 * 지도가 끊기고 깜빡였다. 폐업 수는 분석 결과에 집계로 보여 준다
 */
const APP_CLOSED_MIN_ZOOM = 16;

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
  onSelectStore,
  onLoadError,
  cursor = null,
  flyTo = null,
}: Props) {
  const element = useRef<HTMLDivElement>(null);
  const naver = useRef<{ maps: NaverMapsNS; map: NMap; circle: NCircle; pin: NMarker } | null>(null);
  const storeMarkers = useRef(new Map<string, StoreMarker>());
  const drawn = useRef<DrawnState | null>(null);
  /** 마지막으로 마커를 누른 때. 같은 누르기로 따라오는 지도 click 을 걸러 낸다 */
  const markerClickAt = useRef(0);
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
    onSelectStore,
    onLoadError,
    flyTo,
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
      onSelectStore,
      onLoadError,
      flyTo,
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
            if (was.zIndex !== look.zIndex) kept.marker.setZIndex(look.zIndex);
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
          const state = { look };
          const listener = maps.Event.addListener(marker, "click", () => {
            markerClickAt.current = performance.now();
            state.look.onClick();
          });
          next.set(key, { marker, listener, state });
        };
        const noop = () => {};

        const showClosed = !app || zoom >= APP_CLOSED_MIN_ZOOM;
        for (const store of list) {
          if (!showClosed || store.status !== "closed_1y") continue;
          const at = mapPointToLatLng(store, o);
          if (app) {
            const offset = projection.fromCoordToOffset(new maps.LatLng(at.lat, at.lng));
            if (!visible(offset.x, offset.y)) continue;
          }
          place(`closed|${store.id}`, {
            content: closedDotHtml(store.inside, app),
            zIndex: 5,
            clickable: false,
            title: "",
            lat: at.lat,
            lng: at.lng,
            onClick: noop,
          });
        }

        type Placed = { store: ActiveLayerStore; lat: number; lng: number };
        const points = list
          .filter((store): store is ActiveLayerStore => store.status === "active")
          .map((store) => {
            const at = mapPointToLatLng(store, o);
            const offset = projection.fromCoordToOffset(new maps.LatLng(at.lat, at.lng));
            const item: Placed = { store, lat: at.lat, lng: at.lng };
            return { x: offset.x, y: offset.y, item, group: store.inside ? ("inside" as const) : ("outside" as const) };
          })
          // 고른 매장은 화면 밖이어도 남긴다 (목록에서 고르면 그쪽으로 옮겨 가므로)
          .filter((p) => p.item.store.id === selectedId || visible(p.x, p.y));
        const plans = planStoreMarkers(
          points,
          zoom,
          (p) => p.store.name,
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
              content: clusterBubbleHtml(items.length, inside, app),
              zIndex: inside ? 40 : 20,
              clickable: true,
              title: `매장 ${items.length}곳. 눌러서 확대`,
              lat,
              lng,
              onClick: zoomTo(lat, lng, zoomAfterClusterClick),
            });
            continue;
          }

          const { store, lat, lng } = plan.item;
          const selected = store.id === selectedId;
          const label = plan.kind === "label";
          const select = () => {
            pickedOnMap.current = store.id;
            latest.current.onSelectStore(store.id);
          };
          // 상호명 말풍선: 반경 안이면 그 매장을 고른다.
          // 점(앱은 상가 아이콘): 상호명이 보이도록 확대하며 그 자리로 옮겨 가고, 반경 안이면 멈춘 뒤 그 매장을 고른다
          const onClick = label
            ? inside
              ? select
              : noop
            : zoomTo(lat, lng, (z) => zoomAfterDotClick(z, app), inside ? store.id : null);
          place(`store|${store.id}`, {
            content: label ? storeLabelHtml(store, { inside, selected, app }) : storeDotHtml({ inside, selected, app }),
            zIndex: selected ? 60 : label ? 50 : inside ? 30 : 15,
            clickable: inside || !label,
            title: label ? "" : store.name,
            lat,
            lng,
            onClick,
          });
        }

        // 이번에 쓰지 않은 마커만 지운다. 새 마커가 그려진 뒤(두 프레임 뒤)에 지워 그 사이 비어 보이지 않게 한다
        const stale = [...previous.values()];
        stale.forEach(({ listener }) => maps.Event.removeListener(listener));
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
          const map = new maps.Map(element.current, {
            center: position,
            zoom: ZOOM_FOR_RADIUS[r],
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
          // 길게 누르기: 누른 채로 LONG_PRESS_MS 가 지나면 그 지점을 고른다. 지도를 끌면 취소한다
          let pressTimer: number | null = null;
          let suppressClick = false;
          const cancelPress = () => {
            if (pressTimer !== null) window.clearTimeout(pressTimer);
            pressTimer = null;
          };
          const startPress = (event: { coord?: NLatLng }) => {
            cancelPress();
            const coord = event.coord;
            if (!coord || !latest.current.onLongPressMap) return;
            pressTimer = window.setTimeout(() => {
              pressTimer = null;
              if (disposed) return;
              suppressClick = true;
              const point = { lat: coord.lat(), lng: coord.lng() };
              latest.current.onLongPressMap?.(latLngToMapPoint(point, latest.current.origin));
            }, LONG_PRESS_MS);
          };
          for (const name of ["mousedown", "touchstart"]) {
            listeners.push(maps.Event.addListener(map, name, startPress));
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

  // 앱 GPS 버튼: 보던 배율에서 한 단계 이상 확대하며 현재 위치로 날아가듯 옮긴다 (반경이 들어오는 배율보다 멀지 않게)
  useEffect(() => {
    if (!flyTo || flyTo.key === flownKey.current) return;
    flownKey.current = flyTo.key;
    guard(() => {
      const ctx = naver.current;
      if (!ctx) return;
      const zoom = Math.min(FLY_MAX_ZOOM, Math.max(ctx.map.getZoom() + 1, ZOOM_FOR_RADIUS[latest.current.radiusM]));
      ctx.map.morph(new ctx.maps.LatLng(flyTo.lat, flyTo.lng), zoom, { duration: FLY_DURATION_MS });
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

  // 목록에서 매장을 고르면 지도를 그 매장 위치로 옮긴다.
  // 지도에서 마커를 눌러 고른 것이면 이미 보이는 곳이라 옮기지 않는다(점은 누를 때 확대하며 옮겨 간다)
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
      ctx.circle.setMap(showRadius ? ctx.map : null);
    });
  }, [showPin, showRadius, guard]);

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
        aria-label="네이버지도. 지도를 누르면 그 위치로 중심 핀을 옮깁니다"
      />
    </div>
  );
}
