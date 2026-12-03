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

/**
 * 업종별 말풍선 아이콘의 안쪽 도형. 업종을 모르면 상가 아이콘을 쓴다.
 * 양식·제과점·패스트푸드·호프·치킨·카페는 lucide-react 아이콘 path, 한식·중식·일식·분식은 직접 그린 도형이다
 */
const CATEGORY_ICON_BODY: Record<string, string> = {
  korean: `<path d="M1.8 9.9L1.7 9.7L1.6 9.5L1.5 9.2L1.5 9.0L1.5 8.8L1.5 8.6L1.5 8.4L1.6 8.1L1.7 7.9L1.9 7.7L2.0 7.6L2.2 7.4L2.4 7.2L2.6 7.1L2.6 6.8L2.7 6.6L2.7 6.4L2.8 6.2L2.9 6.0L3.1 5.8L3.2 5.6L3.4 5.4L3.6 5.3L3.9 5.2L4.1 5.1L4.4 5.0L4.7 4.9L4.9 4.8L5.0 4.6L5.2 4.4L5.3 4.2L5.5 4.1L5.8 3.9L6.0 3.8L6.2 3.7L6.5 3.7L6.8 3.6L7.1 3.6L7.3 3.6L7.6 3.6L7.9 3.7L8.1 3.5L8.4 3.4L8.6 3.3L8.9 3.2L9.2 3.2L9.4 3.1L9.7 3.1L10.0 3.1L10.2 3.2L10.5 3.2L10.8 3.3L11.0 3.4L11.3 3.5L11.5 3.7L11.8 3.6L12.1 3.6L12.3 3.6L12.6 3.6L12.9 3.7L13.2 3.7L13.4 3.8L13.6 3.9L13.9 4.1L14.1 4.2L14.2 4.4L14.4 4.6L14.5 4.8L14.7 4.9L15.0 5.0L15.3 5.1L15.5 5.2L15.8 5.3L16.0 5.4L16.2 5.6L16.3 5.8L16.5 6.0L16.6 6.2L16.7 6.4L16.7 6.6L16.8 6.8L16.8 7.1L17.0 7.2L17.2 7.4L17.4 7.6L17.5 7.7L17.7 7.9L17.8 8.1L17.9 8.4L17.9 8.6L17.9 8.8L17.9 9.0L17.9 9.2L17.8 9.5L17.7 9.7L17.6 9.9Z" fill="currentColor" stroke="none"/><path fill-rule="evenodd" d="M1 10.700h17.400c0 4.700-3.600 8-8.700 8S1 15.400 1 10.700ZM3.300 11.800c.2 2 1.200 3.700 2.800 4.900l.6-.6c-1.500-1.100-2.400-2.600-2.600-4.300Z" fill="currentColor" stroke="none"/><rect x="5.800" y="19.300" width="7.800" height="1.400" rx=".3" fill="currentColor" stroke="none"/><ellipse cx="20.900" cy="5.300" rx="2.800" ry="3.300" fill="currentColor" stroke="none"/><path d="M20 8h1.800l-.1 12.100a.8.8 0 0 1-1.600 0Z" fill="currentColor" stroke="none"/>`,
  chinese: `<path d="M1.0 17.0L0.7 16.5L0.5 16.0L0.4 15.5L0.4 15.1L0.6 14.6L0.8 14.2L1.2 13.8L1.7 13.4L1.6 12.9L1.5 12.3L1.6 11.8L1.8 11.4L2.1 11.0L2.5 10.7L3.0 10.4L3.6 10.2L3.7 9.7L3.8 9.2L4.1 8.8L4.4 8.4L4.9 8.1L5.4 8.0L5.9 7.9L6.5 7.9L6.8 7.4L7.1 7.0L7.5 6.7L8.0 6.4L8.5 6.3L9.0 6.3L9.6 6.5L10.1 6.7L10.5 6.3L11.0 6.0L11.5 5.8L12.0 5.8L12.5 5.8L13.0 6.0L13.5 6.3L13.9 6.7L14.4 6.5L15.0 6.3L15.5 6.3L16.0 6.4L16.5 6.7L16.9 7.0L17.2 7.4L17.5 7.9L18.1 7.9L18.6 8.0L19.1 8.1L19.6 8.4L19.9 8.8L20.2 9.2L20.3 9.7L20.4 10.2L21.0 10.4L21.5 10.7L21.9 11.0L22.2 11.4L22.4 11.8L22.5 12.3L22.4 12.9L22.3 13.4L22.8 13.8L23.2 14.2L23.4 14.6L23.6 15.1L23.6 15.5L23.5 16.0L23.3 16.5L23.0 17.0C19.70 18.30 15.80 18.90 12 18.90S4.30 18.30 1 17Z"/><path d="M6.50 11.20l1 1.80M12 9v2.20M17.50 11.20l-1 1.80"/>`,
  japanese: `<path d="M12 2.500c-1.500 0-2.600.9-3.400 2.300L2.300 16.300C1 18.800 2.700 21.500 5.500 21.500h13c2.800 0 4.500-2.700 3.200-5.200L15.400 4.800C14.600 3.400 13.500 2.500 12 2.500Z"/><rect x="8.500" y="13.500" width="7" height="8" fill="currentColor"/>`,
  western: `<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>`,
  bakery: `<path d="M10.2 18H4.774a1.5 1.5 0 0 1-1.352-.97 11 11 0 0 1 .132-6.487"/><path d="M18 10.2V4.774a1.5 1.5 0 0 0-.97-1.352 11 11 0 0 0-6.486.132"/><path d="M18 5a4 3 0 0 1 4 3 2 2 0 0 1-2 2 10 10 0 0 0-5.139 1.42"/><path d="M5 18a3 4 0 0 0 3 4 2 2 0 0 0 2-2 10 10 0 0 1 1.42-5.14"/><path d="M8.709 2.554a10 10 0 0 0-6.155 6.155 1.5 1.5 0 0 0 .676 1.626l9.807 5.42a2 2 0 0 0 2.718-2.718l-5.42-9.807a1.5 1.5 0 0 0-1.626-.676"/>`,
  fastfood: `<path d="M12 16H4a2 2 0 1 1 0-4h16a2 2 0 1 1 0 4h-4.25"/><path d="M5 12a2 2 0 0 1-2-2 9 7 0 0 1 18 0 2 2 0 0 1-2 2"/><path d="M5 16a2 2 0 0 0-2 2 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 2 2 0 0 0-2-2q0 0 0 0"/><path d="m6.67 12 6.13 4.6a2 2 0 0 0 2.8-.4l3.15-4.2"/>`,
  snack: `<path d="M6 3.5c-2.6 1-2.6 3 0 4c-2.6 1-2.6 3 0 4c-2.6 1-2.6 3 0 4c-2.6 1-2.6 3 0 4"/><path d="M18 3.5c2.6 1 2.6 3 0 4c2.6 1 2.6 3 0 4c2.6 1 2.6 3 0 4c2.6 1 2.6 3 0 4"/><path d="M6 3.5c2 .9 10 .9 12 0M6 7.5c2-.9 10-.9 12 0M6 11.5c2 .9 10 .9 12 0M6 15.5c2-.9 10-.9 12 0M6 19.5c2 .9 10 .9 12 0"/><path d="M12 .8v2.400M12 20.500v2.700"/>`,
  pub_chicken: `<path d="M17 11h1a3 3 0 0 1 0 6h-1"/><path d="M9 12v6"/><path d="M13 12v6"/><path d="M14 7.5c-1 0-1.44.5-3 .5s-2-.5-3-.5-1.72.5-2.5.5a2.5 2.5 0 0 1 0-5c.78 0 1.57.5 2.5.5S9.44 2 11 2s2 1.5 3 1.5 1.72-.5 2.5-.5a2.5 2.5 0 0 1 0 5c-.78 0-1.5-.5-2.5-.5Z"/><path d="M5 8v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8"/>`,
  cafe: `<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>`,
};

/** 위아래로 꽉 찬 아이콘은 동그라미 밖으로 튀어나와 보여 여백을 더 둔다 */
const CATEGORY_ICON_VIEWBOX: Record<string, string> = {
  western: "-3 -3 30 30",
};

/** 말풍선 왼쪽 동그라미 안의 업종 아이콘. 모르는 업종이면 기존 상가 아이콘 */
export function categoryIconSvg(categoryId: string | undefined, size: number, strokeWidth: number): string {
  const body = categoryId === undefined ? undefined : CATEGORY_ICON_BODY[categoryId];
  if (body === undefined) {
    return STORE_ICON.replace('width="14" height="14"', `width="${size}" height="${size}"`);
  }
  return `<svg width="${size}" height="${size}" viewBox="${(categoryId && CATEGORY_ICON_VIEWBOX[categoryId]) || "0 0 24 24"}" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" data-category-icon="${categoryId}">${body}</svg>`;
}

/** 가까이 볼 때의 상호명 말풍선. 꼬리 끝이 매장 위치에 닿는다 */
export function storeLabelHtml(
  store: { name: string; categoryLabel: string; categoryId?: string },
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
    return `<div data-map-marker title="${title}" class="-translate-x-1/2 -translate-y-full pb-1 flex flex-col items-center cursor-pointer"><div class="${box} flex items-center gap-1 rounded-full border-[1.5px] py-0.5 pl-0.5 pr-2.5 whitespace-nowrap"><span class="${icon} flex size-5 shrink-0 items-center justify-center rounded-full">${categoryIconSvg(store.categoryId, 17, 2)}</span><span class="max-w-[8rem] truncate text-xs font-bold">${name}</span></div><div class="${tail} -mt-px size-0 border-x-[5px] border-t-[6px] border-x-transparent"></div></div>`;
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
  return `<div data-map-marker title="${title}" class="-translate-x-1/2 -translate-y-full pb-1.5 flex flex-col items-center cursor-pointer"><div class="${box} flex items-center gap-1.5 rounded-xl border-2 py-1 pl-1 pr-2.5 shadow-soft whitespace-nowrap"><span class="${icon} flex size-6 shrink-0 items-center justify-center rounded-full">${categoryIconSvg(store.categoryId, 20, 2)}</span><span class="max-w-[9rem] truncate text-[13px] font-bold">${name}</span></div><div class="${tail} -mt-px size-0 border-x-[6px] border-t-[7px] border-x-transparent"></div></div>`;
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
