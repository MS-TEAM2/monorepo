/**
 * 지도 핀 모양. viewBox `-15 -38 30 38` 기준이며 (0, -1)이 핀 끝(가리키는 지점)이다.
 * 반경 중심 핀·흐린 핀(naver-map-layer)과 지도에서 위치를 고를 때의 커서가 함께 쓴다.
 */
export const PIN_PATH = "M0 -1 C -2.5 -9 -13 -15 -13 -25 A 13 13 0 1 1 13 -25 C 13 -15 2.5 -9 0 -1 Z";

/** 커서 이미지에서 핀 끝의 위치(px). viewBox 원점이 (15, 38)만큼 옮겨져 있다 */
const HOTSPOT = { x: 15, y: 37 };

/**
 * 지도에서 위치를 고를 때 쓸 CSS cursor 값. 반경 중심 핀과 같은 모양이고 핀 끝이 누르는 지점이다 (SCRUM-219).
 * 색은 globals.css 토큰에서 읽어 넘긴다. 색을 못 읽으면(서버 렌더링 등) 십자 커서를 쓴다.
 */
export function pinCursor(fill: string, stroke: string): string {
  if (!fill || !stroke) return "crosshair";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="38" viewBox="-15 -38 30 38">` +
    `<path d="${PIN_PATH}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>` +
    `<circle cy="-25" r="5" fill="${stroke}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${HOTSPOT.x} ${HOTSPOT.y}, crosshair`;
}
