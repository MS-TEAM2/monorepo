/**
 * 네이버지도 매장 마커의 확대 단계별 표시 (SCRUM-106).
 * 가까이 모인 매장은 점포 수 묶음 원으로 묶고, 묶이지 않은 매장은 모두 아이콘으로 보여 준다.
 * 영업 매장은 주황 테두리의 동그란 상가 아이콘, 1년 내 폐업 매장은 회색 네모의 닫힌 가게 아이콘이라 색을 못 봐도 모양으로 구별된다.
 * 반경 안 영업 매장은 가까이 볼 때 상호명 말풍선으로 바뀐다. 색은 SCRUM-191 시안 토큰을 따른다.
 */

import { clusterPoints, type ScreenPoint } from "@/lib/cluster";

/** 이 확대 수준부터 혼자 있는 매장을 상호명 말풍선으로 보여 준다 */
export const LABEL_ZOOM = 18;
/**
 * 앱(웹뷰)은 골목이 보이는 배율(16)부터 상호명을 보여 준다. 말풍선끼리 겹치는 매장만 상가 아이콘으로 남긴다.
 * 웹은 그대로 LABEL_ZOOM 이다
 */
export const APP_LABEL_ZOOM = 16;

/** 상호명 말풍선을 보여 주기 시작하는 배율 */
export function labelZoom(app = false): number {
  return app ? APP_LABEL_ZOOM : LABEL_ZOOM;
}

/**
 * 확대 수준별 묶음 칸 크기(px). 멀리 볼수록 크게 묶는다.
 * 앱은 화면이 좁아 묶음 원이 겹치므로 칸을 더 크게 잡아 한두 개로 합친다 (SCRUM-238).
 */
export function clusterCellForZoom(zoom: number, app = false): number {
  if (app) {
    // 상호명을 보여 주는 배율부터는 칸을 줄여 혼자 있는 매장(상호명)이 더 많이 보이게 한다
    if (zoom <= 14) return 144;
    if (zoom < APP_LABEL_ZOOM) return 120;
    if (zoom < LABEL_ZOOM) return 80;
    return 72;
  }
  if (zoom <= 14) return 96;
  if (zoom <= 16) return 80;
  if (zoom < LABEL_ZOOM) return 64;
  return 56;
}

/** 상호명 말풍선(아이콘+이름 최대 8rem·9rem)이 차지하는 가로 폭(px) 안팎 */
const APP_LABEL_CELL_WIDTH = 112;
const WEB_LABEL_CELL_WIDTH = 128;

export type StoreMarkerMode = "icon" | "label";

/** 묶이지 않은 반경 안 영업 매장을 아이콘으로 그릴지 상호명 말풍선으로 그릴지 */
export function singleStoreMode(zoom: number, app = false): StoreMarkerMode {
  // 웹·앱 모두 배율과 상관없이 혼자 있는 매장은 바로 상호명을 보여 준다. 겹치는 매장은 묶음 원으로 합친다
  void zoom;
  void app;
  return "label";
}

/** 묶음 단위. 반경 안 영업·반경 밖 영업·폐업(반경 안팎 함께)은 따로 묶어 숫자가 섞이지 않게 한다 */
export type MarkerGroup = "inside" | "outside" | "closed";

export type MarkerPlan<T> =
  | { kind: "cluster"; group: MarkerGroup; x: number; y: number; items: T[] }
  | { kind: "label" | "icon"; group: MarkerGroup; x: number; y: number; item: T };

/**
 * 화면 좌표의 매장을 묶음 원·상호명 말풍선·아이콘으로 나눈다.
 * 묶음 칸에 혼자 있는 매장은 빠짐없이 한꺼번에 그린다: 상호명 배율이면 영업 매장은 모두 상호명 말풍선(반경 밖은 흐리게),
 * 그 전 배율이면 아이콘. 폐업 매장은 상호를 공개하지 않아 늘 아이콘이다.
 * `first` 가 참인 매장(고른 매장)은 맨 뒤에 둬 다른 마커보다 위에 그려지게 한다.
 */
export function planStoreMarkers<T>(
  points: readonly (ScreenPoint<T> & { group: MarkerGroup })[],
  zoom: number,
  _nameOf: (item: T) => string,
  first: (item: T) => boolean = () => false,
  app = false,
): MarkerPlan<T>[] {
  const cell = clusterCellForZoom(zoom, app);
  // 상호명 말풍선이 가로로 길어 칸 너비를 말풍선 폭 이상으로 잡아 옆 매장과 겹치지 않게 한다
  const cellWidth = Math.max(cell, app ? APP_LABEL_CELL_WIDTH : WEB_LABEL_CELL_WIDTH);
  const plans: MarkerPlan<T>[] = [];
  const singles: { group: MarkerGroup; x: number; y: number; item: T }[] = [];

  for (const group of ["inside", "outside", "closed"] as const) {
    for (const cluster of clusterPoints(
      points.filter((p) => p.group === group),
      cellWidth,
      cell,
    )) {
      const [only] = cluster.items;
      if (cluster.items.length === 1 && only !== undefined) {
        singles.push({ group, x: cluster.x, y: cluster.y, item: only });
        continue;
      }
      plans.push({ kind: "cluster", group, x: cluster.x, y: cluster.y, items: cluster.items });
    }
  }

  const labels = singleStoreMode(zoom, app) === "label";
  singles.sort((a, b) => Number(first(a.item)) - Number(first(b.item)));
  for (const single of singles) {
    plans.push({ kind: labels && single.group !== "closed" ? "label" : "icon", ...single });
  }
  return plans;
}

/** 네이버지도 최대 확대 수준 */
export const MAX_MAP_ZOOM = 21;

/** 더 확대해도 풀리지 않는 묶음(최대 확대이거나 같은 자리)이면 확대 대신 목록 창으로 보여 준다 */
export function shouldListCluster(zoom: number, points: readonly { lat: number; lng: number }[]): boolean {
  if (zoom >= MAX_MAP_ZOOM) return true;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  // 위경도 0.00002도(약 2m) 안에 모여 있으면 같은 건물·같은 자리로 본다
  return Math.max(...lats) - Math.min(...lats) < 0.00002 && Math.max(...lngs) - Math.min(...lngs) < 0.00002;
}

/** 묶음 원을 누르면 그 자리로 두 단계 확대한다. 네이버지도 최대 확대(21)는 넘기지 않는다 */
export function zoomAfterClusterClick(zoom: number): number {
  return Math.min(zoom + 2, MAX_MAP_ZOOM);
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/**
 * 마커 모양의 공통 원칙.
 * - 앱(웹뷰)은 그림자(box-shadow)와 opacity 를 쓰지 않는다. 마커마다 따로 합성 층이 생겨 지도를 움직일 때 끊기고 깜빡인다.
 *   흐린 색은 색 자체의 투명도(`/50` 등)로 낸다. 웹은 옅은 그림자로 지도 위에 띄운다.
 * - 마우스를 올리면 살짝 커진다(globals.css [data-map-marker]). 겹친 마커는 지도 쪽에서 맨 위로 올린다(naver-map-layer).
 */
const APP_CLUSTER_IN = "bg-primary text-white border-white outline-4 outline-primary/15";
const APP_CLUSTER_OUT = "bg-white text-ink-500 border-ink-200 outline-4 outline-ink-300/15";
const APP_CLUSTER_CLOSED = "bg-map-closed-stroke text-white border-white outline-4 outline-map-closed/25";

/**
 * 점포 수 묶음 원. 수가 많을수록 크게. 반경 안 영업은 주황, 반경 밖은 흐린 색, 폐업 묶음은 회색이다.
 * 앱에서는 작게 그린다: 28·32·36px(1~9·10~49·50개 이상), 반경 밖·폐업은 한 단계 작게 (SCRUM-238).
 */
export function clusterBubbleHtml(count: number, group: MarkerGroup | boolean, app = false): string {
  const kind: MarkerGroup = typeof group === "boolean" ? (group ? "inside" : "outside") : group;
  if (app) {
    const big = kind === "inside";
    const size = big
      ? count >= 50
        ? "size-9 text-[13px]"
        : count >= 10
          ? "size-8 text-[13px]"
          : "size-7 text-xs"
      : count >= 50
        ? "size-7 text-xs"
        : count >= 10
          ? "size-[26px] text-xs"
          : "size-6 text-[11px]";
    const tone = kind === "inside" ? APP_CLUSTER_IN : kind === "closed" ? APP_CLUSTER_CLOSED : APP_CLUSTER_OUT;
    return `<div data-map-marker aria-hidden="true" class="${size} ${tone} -translate-x-1/2 -translate-y-1/2 flex items-center justify-center rounded-full border-[1.5px] font-bold tabular-nums cursor-pointer">${count}</div>`;
  }
  const size =
    kind === "closed"
      ? count >= 100
        ? "size-12 text-sm"
        : count >= 10
          ? "size-10 text-[13px]"
          : "size-8 text-xs"
      : count >= 100
        ? "size-14 text-[15px]"
        : count >= 10
          ? "size-11 text-sm"
          : "size-9 text-[13px]";
  const tone =
    kind === "inside"
      ? "bg-brand-light text-white ring-4 ring-brand-light/25"
      : kind === "closed"
        ? "bg-map-closed-stroke text-white ring-4 ring-map-closed/30"
        : "bg-map-store-out text-white opacity-80 ring-4 ring-map-store-out/25";
  return `<div data-map-marker aria-hidden="true" class="${size} ${tone} -translate-x-1/2 -translate-y-1/2 flex items-center justify-center rounded-full border-2 border-card font-extrabold shadow-soft cursor-pointer">${count}</div>`;
}

const STORE_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10v10h16V10"/><path d="M2 10l2-6h16l2 6"/><path d="M2 10a3 3 0 0 0 6 0a3 3 0 0 0 4 0a3 3 0 0 0 4 0a3 3 0 0 0 6 0"/><path d="M10 20v-5h4v5"/></svg>`;

/** 작은 상점 그림 (아이콘 마커·작은 말풍선) */
const STORE_ICON_SM = STORE_ICON.replace('width="14" height="14"', 'width="12" height="12"').replace(
  'stroke-width="2.2"',
  'stroke-width="2.4"',
);

/** 문 닫은 가게: 상점 지붕 아래 X. 영업 아이콘과 모양부터 다르다 */
const CLOSED_ICON = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 9l2-5h16l2 5"/><path d="M4 9v11h16V9"/><path d="M9.5 12.5l5 5M14.5 12.5l-5 5"/></svg>`;

/** 가까이 볼 때의 상호명 말풍선. 꼬리 끝이 매장 위치에 닿는다 */
export function storeLabelHtml(
  store: { name: string; categoryLabel: string },
  options: { inside: boolean; selected: boolean; app?: boolean },
): string {
  const { inside, selected, app = false } = options;
  const name = escapeHtml(store.name);
  const title = escapeHtml(`${store.name} · ${store.categoryLabel}`);
  if (app) {
    const box = selected
      ? "bg-primary text-white border-primary"
      : inside
        ? "bg-white text-foreground border-brand-300"
        : "bg-white text-ink-500 border-ink-200";
    const icon = selected ? "bg-white text-primary" : inside ? "bg-brand-50 text-brand" : "bg-ink-200/40 text-ink-400";
    const tail = selected ? "border-t-primary" : inside ? "border-t-brand-300" : "border-t-ink-200";
    return `<div data-map-marker title="${title}" class="-translate-x-1/2 -translate-y-full pb-1 flex flex-col items-center cursor-pointer"><div class="${box} flex items-center gap-1 rounded-full border-[1.5px] py-0.5 pl-0.5 pr-2.5 whitespace-nowrap"><span class="${icon} flex size-5 shrink-0 items-center justify-center rounded-full">${STORE_ICON_SM}</span><span class="max-w-[8rem] truncate text-xs font-bold">${name}</span></div><div class="${tail} -mt-px size-0 border-x-[5px] border-t-[6px] border-x-transparent"></div></div>`;
  }
  const box = selected
    ? "bg-primary text-white border-primary"
    : inside
      ? "bg-card text-foreground border-brand-light"
      : "bg-card text-ink-500 border-line-strong opacity-80";
  const icon = selected
    ? "bg-white text-primary"
    : inside
      ? "bg-brand-light text-white"
      : "bg-map-store-out text-white";
  const tail = selected ? "border-t-primary" : inside ? "border-t-brand-light" : "border-t-line-strong";
  return `<div data-map-marker title="${title}" class="-translate-x-1/2 -translate-y-full pb-1.5 flex flex-col items-center cursor-pointer"><div class="${box} flex items-center gap-1.5 rounded-xl border-2 py-1 pl-1 pr-2.5 shadow-soft whitespace-nowrap"><span class="${icon} flex size-6 shrink-0 items-center justify-center rounded-full">${STORE_ICON}</span><span class="max-w-[9rem] truncate text-[13px] font-bold">${name}</span></div><div class="${tail} -mt-px size-0 border-x-[6px] border-t-[7px] border-x-transparent"></div></div>`;
}

/**
 * 묶이지 않은 영업 매장. 흰 동그라미에 주황 상가 그림. 반경 밖은 흐린 회갈색, 고른 매장은 주황으로 채운다.
 */
export function storeIconHtml(options: { inside: boolean; selected: boolean; app?: boolean }): string {
  const { inside, selected, app = false } = options;
  const tone = selected
    ? `${app ? "size-8" : "size-9"} bg-primary text-white border-white outline-4 outline-primary/25`
    : inside
      ? `${app ? "size-6" : "size-7"} bg-white text-brand border-brand-light`
      : `${app ? "size-[22px]" : "size-6"} bg-white text-map-store-out border-map-store-out`;
  const lift = app ? "" : " shadow-soft";
  return `<div data-map-marker aria-hidden="true" class="${tone}${lift} -translate-x-1/2 -translate-y-1/2 flex items-center justify-center rounded-full border-2 cursor-pointer">${STORE_ICON_SM}</div>`;
}

/**
 * 묶이지 않은 1년 내 폐업 매장. 둥근 네모에 회색 바탕, 닫힌 가게 그림. 반경 밖은 옅은 회색.
 * 상호는 공개하지 않으므로 이름(title)을 달지 않는다.
 */
export function closedIconHtml(options: { inside: boolean; selected?: boolean; app?: boolean }): string {
  const { inside, selected = false, app = false } = options;
  const tone = selected
    ? `${app ? "size-7" : "size-8"} bg-ink-700 text-white border-white outline-4 outline-map-closed/40`
    : inside
      ? `${app ? "size-[22px]" : "size-6"} bg-map-closed-stroke text-white border-white`
      : `${app ? "size-5" : "size-[22px]"} bg-map-closed-light text-map-closed-stroke border-white`;
  const lift = app ? "" : " shadow-soft";
  return `<div data-map-marker aria-hidden="true" class="${tone}${lift} -translate-x-1/2 -translate-y-1/2 flex items-center justify-center rounded-[7px] border-[1.5px] cursor-pointer">${CLOSED_ICON}</div>`;
}

/**
 * GPS 버튼으로 찾은 내 위치. 파란 점이 몇 번 깜빡이며 퍼지는 고리로 "여기"를 알린 뒤, 옅은 고리만 천천히 숨 쉰다.
 * key 가 바뀌면(다시 누르면) 마커를 새로 그려 깜빡임이 처음부터 다시 나온다.
 */
export function myLocationHtml(): string {
  return `<div data-my-location aria-hidden="true" class="relative size-5 -translate-x-1/2 -translate-y-1/2"><span class="absolute -inset-4 rounded-full bg-map-me/25 motion-safe:animate-[me-ring_1.4s_ease-out_infinite]"></span><span class="absolute inset-0 rounded-full border-[3px] border-white bg-map-me shadow-[0_1px_4px_rgb(0_0_0/0.3)] motion-safe:animate-[me-blink_0.5s_ease-in-out_6_alternate]"></span></div>`;
}
