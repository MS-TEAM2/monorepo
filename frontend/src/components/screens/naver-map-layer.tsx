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
};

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
}: Props) {
  const element = useRef<HTMLDivElement>(null);
  const naver = useRef<{ maps: NaverMapsNS; map: NMap; circle: NCircle; pin: NMarker } | null>(null);
  const storeMarkers = useRef<NMarker[]>([]);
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
    };
  });

  const broken = useRef(false);

  /** 인증 실패 등으로 지도 호출이 예외를 던지면 페이지 오류 화면 대신 예시 지도로 바꾼다 (SCRUM-106과 같은 방식) */
  const fail = useCallback(() => {
    if (broken.current) return;
    broken.current = true;
    naver.current = null;
    storeMarkers.current = [];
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
   */
  const drawStores = useCallback(
    () =>
      guard(() => {
        const ctx = naver.current;
        if (!ctx) return;
        storeMarkers.current.forEach((marker) => marker.setMap(null));
        const { origin: o, stores: list, selectedStoreId: selectedId } = latest.current;
        const { maps, map } = ctx;
        const zoom = map.getZoom();
        const projection = map.getProjection();
        const markers: NMarker[] = [];

        for (const store of list) {
          if (store.status !== "closed_1y") continue;
          const at = mapPointToLatLng(store, o);
          markers.push(
            new maps.Marker({
              map,
              position: new maps.LatLng(at.lat, at.lng),
              icon: { content: closedDotHtml(store.inside), anchor: new maps.Point(0, 0) },
              zIndex: 5,
              clickable: false,
            }),
          );
        }

        type Placed = { store: ActiveLayerStore; lat: number; lng: number };
        const points = list
          .filter((store): store is ActiveLayerStore => store.status === "active")
          .map((store) => {
            const at = mapPointToLatLng(store, o);
            const offset = projection.fromCoordToOffset(new maps.LatLng(at.lat, at.lng));
            const item: Placed = { store, lat: at.lat, lng: at.lng };
            return { x: offset.x, y: offset.y, item, group: store.inside ? ("inside" as const) : ("outside" as const) };
          });
        const plans = planStoreMarkers(
          points,
          zoom,
          (p) => p.store.name,
          (p) => p.store.id === selectedId,
          document.documentElement.hasAttribute(APP_MODE_ATTRIBUTE),
        );

        for (const plan of plans) {
          const inside = plan.group === "inside";
          if (plan.kind === "cluster") {
            const { items } = plan;
            const lat = items.reduce((sum, p) => sum + p.lat, 0) / items.length;
            const lng = items.reduce((sum, p) => sum + p.lng, 0) / items.length;
            const position = new maps.LatLng(lat, lng);
            const marker = new maps.Marker({
              map,
              position,
              icon: { content: clusterBubbleHtml(items.length, inside), anchor: new maps.Point(0, 0) },
              title: `매장 ${items.length}곳. 눌러서 확대`,
              zIndex: inside ? 40 : 20,
              clickable: true,
            });
            // 묶음 원을 누르면 그 자리로 확대해 묶음을 풀어 본다
            maps.Event.addListener(marker, "click", () =>
              guard(() => map.morph(position, zoomAfterClusterClick(map.getZoom()))),
            );
            markers.push(marker);
            continue;
          }

          const { store, lat, lng } = plan.item;
          const selected = store.id === selectedId;
          const label = plan.kind === "label";
          const marker = new maps.Marker({
            map,
            position: new maps.LatLng(lat, lng),
            icon: {
              content: label ? storeLabelHtml(store, { inside, selected }) : storeDotHtml({ inside, selected }),
              anchor: new maps.Point(0, 0),
            },
            title: label ? undefined : store.name,
            zIndex: selected ? 60 : label ? 50 : inside ? 30 : 15,
            clickable: inside,
          });
          if (inside) maps.Event.addListener(marker, "click", () => latest.current.onSelectStore(store.id));
          markers.push(marker);
        }
        storeMarkers.current = markers;
      }),
    [guard],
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
              if (event.coord) {
                const point = { lat: event.coord.lat(), lng: event.coord.lng() };
                latest.current.onPressMap(latLngToMapPoint(point, latest.current.origin));
              }
            }),
          );
          // 확대·이동이 끝날 때마다 묶음을 다시 계산한다
          listeners.push(maps.Event.addListener(map, "idle", drawStores));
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
      storeMarkers.current = [];
      draftMarker.current = null;
    };
  }, [clientId, drawStores, fail, guard]);

  // 동네를 바꾸면 핀 위치로 지도를 옮기고 반경이 들어오게 확대한다.
  // 반경만 바꿀 때는 사용자가 보던 배율과 위치를 그대로 두고 원 크기만 바꾼다(아래 효과)
  useEffect(() => {
    guard(() => {
      const ctx = naver.current;
      if (!ctx) return;
      const pinAt = mapPointToLatLng(latest.current.pinCenter, origin);
      ctx.map.setCenter(new ctx.maps.LatLng(pinAt.lat, pinAt.lng));
      ctx.map.setZoom(ZOOM_FOR_RADIUS[latest.current.radiusM]);
    });
  }, [origin, guard]);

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

  // 매장을 고르면(목록에서 눌러도) 지도를 그 매장 위치로 옮긴다
  useEffect(() => {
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
    <div
      className={cn("absolute inset-0 isolate", cursor && "[&_*]:[cursor:var(--map-cursor)]!")}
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
