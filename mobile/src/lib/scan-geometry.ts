/**
 * 문서 스캐너 화면의 안내 테두리 위치와, 찍은 사진에서 그 테두리만큼 잘라 낼 영역을 계산한다.
 * React Native 에 의존하지 않는 순수 함수라 vitest 로 확인한다.
 */

export type Size = { width: number; height: number };
export type Rect = { x: number; y: number; width: number; height: number };

/** 계약서(A4) 세로:가로 비율 */
export const A4_RATIO = 297 / 210;

/**
 * 안내 테두리. 화면 폭에서 좌우 여백을 빼고 A4 비율로 세우되, 위아래 막대 사이에 들어가게 줄인다.
 * top·bottom 은 위 막대·아래 막대(촬영 버튼)가 차지하는 높이.
 */
export function guideFrame(
  view: Size,
  { top, bottom, side = 24 }: { top: number; bottom: number; side?: number },
): Rect {
  const availableHeight = Math.max(0, view.height - top - bottom);
  let width = Math.max(0, view.width - side * 2);
  let height = width * A4_RATIO;
  if (height > availableHeight) {
    height = availableHeight;
    width = height / A4_RATIO;
  }
  return {
    x: (view.width - width) / 2,
    y: top + (availableHeight - height) / 2,
    width,
    height,
  };
}

/**
 * 화면의 테두리를 사진 좌표로 바꾼다. 미리보기는 사진을 화면에 꽉 채워(cover) 가운데를 보여 준다고 본다.
 * 가장자리가 잘리지 않게 margin(테두리 크기 대비 비율)만큼 넉넉히 자르고, 사진 밖으로 나가지 않게 맞춘다.
 */
export function photoCrop(frame: Rect, view: Size, photo: Size, margin = 0.03): Rect {
  const scale = Math.max(view.width / photo.width, view.height / photo.height);
  const offsetX = (photo.width * scale - view.width) / 2;
  const offsetY = (photo.height * scale - view.height) / 2;
  const padX = frame.width * margin;
  const padY = frame.height * margin;
  const left = (frame.x - padX + offsetX) / scale;
  const top = (frame.y - padY + offsetY) / scale;
  const right = (frame.x + frame.width + padX + offsetX) / scale;
  const bottom = (frame.y + frame.height + padY + offsetY) / scale;
  const x = Math.max(0, Math.floor(left));
  const y = Math.max(0, Math.floor(top));
  return {
    x,
    y,
    width: Math.max(1, Math.min(photo.width, Math.ceil(right)) - x),
    height: Math.max(1, Math.min(photo.height, Math.ceil(bottom)) - y),
  };
}

/** 글자 인식에 충분한 긴 변 길이(px). 이보다 크면 줄여서 파일당 10MB 를 넘지 않게 한다 */
export const SCAN_MAX_EDGE = 2000;

/** 잘라 낸 사진을 줄일 크기. 이미 작으면 null(줄이지 않음) */
export function scanResize(size: Size, maxEdge = SCAN_MAX_EDGE): Size | null {
  const longest = Math.max(size.width, size.height);
  if (longest <= maxEdge) return null;
  const ratio = maxEdge / longest;
  return { width: Math.round(size.width * ratio), height: Math.round(size.height * ratio) };
}
