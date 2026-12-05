/**
 * 계약서 스캐너의 자동 촬영 판단 (SCRUM-386).
 * 카메라 프레임을 작은 밝기 격자(luma grid)로 줄인 뒤, 안내 테두리 안에 종이가 들어와 가만히 있는지 판단한다.
 * React Native 에 의존하지 않는 순수 함수라 vitest 로 확인한다. `sampleLuma` 는 프레임 처리 스레드(worklet)에서도 돈다.
 *
 * 종이 판단은 두 가지를 본다.
 * 1. 테두리 안쪽이 밝고 고르다(글자 줄은 격자에서 평균이 나 종이 색에 가깝게 보인다).
 * 2. 테두리 바로 안쪽이 바로 바깥보다 밝다(종이 가장자리가 테두리에 맞았다).
 * 종이가 테두리보다 작으면 1번이, 테두리보다 크면(너무 가까우면) 2번이 깨진다. 흰 책상 위처럼 종이와 배경의 밝기가
 * 비슷하면 판단하지 못해 자동 촬영하지 않으므로, 사용자는 언제나 촬영 버튼으로 직접 찍을 수 있다.
 * 기준값은 실기기에서 맞춰야 하므로 상수로 모아 두었다.
 */
import { photoCrop, type Rect, type Size } from "./scan-geometry";

/** 프레임을 줄이는 격자의 가로 칸 수. 세로 칸 수는 프레임 비율로 정한다 */
export const GRID_COLS = 48;

/** 종이가 있다고 볼 최소 밝기(0–255). 이보다 어두우면 조명이 부족하다고 본다 */
export const MIN_PAPER_BRIGHTNESS = 90;
/** 테두리 안쪽 칸 중 종이 밝기에 가까운 칸의 최소 비율 */
export const MIN_COVERAGE = 0.82;
/** 테두리 안쪽 가장자리가 바깥보다 이만큼(0–255) 밝아야 종이 가장자리로 본다 */
export const MIN_EDGE_CONTRAST = 14;
/** 가장자리 변 4개 중 이만큼 이상 맞아야 한다(손으로 가린 변이나 화면 밖으로 잘린 변 하나는 봐준다) */
export const MIN_EDGE_SIDES = 3;
/** 종이 밝기의 이 비율 이상이면 종이 칸으로 센다(글자 줄이 섞인 칸 허용) */
const PAPER_RELATIVE = 0.6;
/** 안쪽 영역을 테두리보다 이만큼(비율) 줄여 센다. 모서리 둥근 곳과 그림자를 피한다 */
const INNER_SHRINK = 0.06;
/** 가장자리 비교 띠의 두께(짧은 변 대비 비율) */
const EDGE_BAND = 0.05;

/** 이 이상 움직이면(칸 평균 밝기 차) 아직 흔들린다고 본다 */
export const MAX_MOTION = 6;
/** 종이가 맞은 채로 가만히 있어야 하는 시간(ms) */
export const HOLD_MS = 700;
/** 한 장 찍은 뒤 종이가 사라지거나 흔들린 채 이만큼 지나야 다음 장을 찍을 수 있다(ms) */
export const REARM_MS = 900;

export type Grid = { cols: number; rows: number; data: ArrayLike<number> };

export type DetectState = "dark" | "searching" | "ready";

export type Analysis = {
  state: DetectState;
  /** 테두리 안쪽 칸 중 종이 밝기에 가까운 비율(0–1) */
  coverage: number;
  /** 종이 가장자리로 맞은 변의 수(0–4) */
  edgeSides: number;
  /** 안쪽 밝기(상위 10% 기준) */
  brightness: number;
};

/**
 * 프레임의 밝기 면(Y 면)을 `cols × rows` 칸으로 줄인다. 칸마다 원본의 해당 구역 가운데 한 점이 아니라
 * 구역 안의 몇 점을 평균해 글자 한 줄이 격자에서 튀지 않게 한다. 프레임 처리 스레드에서 돈다.
 */
export function sampleLuma(
  plane: Uint8Array,
  width: number,
  height: number,
  bytesPerRow: number,
  cols: number,
  rows: number,
): number[] {
  "worklet";
  const out: number[] = new Array(cols * rows);
  const cellW = width / cols;
  const cellH = height / rows;
  // 칸마다 3×3 점을 평균한다
  const taps = 3;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let sum = 0;
      for (let ty = 0; ty < taps; ty++) {
        const y = Math.min(height - 1, Math.floor((row + (ty + 0.5) / taps) * cellH));
        for (let tx = 0; tx < taps; tx++) {
          const x = Math.min(width - 1, Math.floor((col + (tx + 0.5) / taps) * cellW));
          sum += plane[y * bytesPerRow + x] ?? 0;
        }
      }
      out[row * cols + col] = Math.round(sum / (taps * taps));
    }
  }
  return out;
}

/** 화면의 안내 테두리가 격자에서 차지하는 칸 영역. 미리보기는 화면에 꽉 채워(cover) 보인다고 본다 */
export function guideRegion(frame: Rect, view: Size, grid: Pick<Grid, "cols" | "rows">): Rect {
  return photoCrop(frame, view, { width: grid.cols, height: grid.rows }, 0);
}

function shrink(rect: Rect, ratio: number): Rect {
  const dx = Math.round(rect.width * ratio);
  const dy = Math.round(rect.height * ratio);
  return {
    x: rect.x + dx,
    y: rect.y + dy,
    width: Math.max(1, rect.width - dx * 2),
    height: Math.max(1, rect.height - dy * 2),
  };
}

function cellsOf(grid: Grid, rect: Rect): number[] {
  const values: number[] = [];
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(grid.cols, rect.x + rect.width);
  const y1 = Math.min(grid.rows, rect.y + rect.height);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) values.push(grid.data[y * grid.cols + x] ?? 0);
  }
  return values;
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** 안쪽 칸의 상위 10% 밝기. 그림자나 글자에 덜 흔들리는 종이 밝기 */
function brightnessOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))] ?? 0;
}

/** 테두리의 네 변마다 "안쪽 띠 − 바깥 띠" 평균 밝기. 바깥 띠가 격자 밖으로 나간 변은 null */
function edgeContrasts(grid: Grid, region: Rect): (number | null)[] {
  const band = Math.max(1, Math.round(Math.min(region.width, region.height) * EDGE_BAND));
  const { x, y, width, height } = region;
  const strips: [Rect, Rect][] = [
    [
      { x, y, width, height: band },
      { x, y: y - band, width, height: band },
    ],
    [
      { x, y: y + height - band, width, height: band },
      { x, y: y + height, width, height: band },
    ],
    [
      { x, y, width: band, height },
      { x: x - band, y, width: band, height },
    ],
    [
      { x: x + width - band, y, width: band, height },
      { x: x + width, y, width: band, height },
    ],
  ];
  return strips.map(([inside, outside]) => {
    const insideMean = mean(cellsOf(grid, inside));
    const outsideMean = mean(cellsOf(grid, outside));
    if (insideMean === null || outsideMean === null) return null;
    return insideMean - outsideMean;
  });
}

/** 격자 한 장에서 테두리 안에 종이가 맞았는지 본다 */
export function analyzeGrid(grid: Grid, region: Rect): Analysis {
  const inner = cellsOf(grid, shrink(region, INNER_SHRINK));
  const brightness = brightnessOf(inner);
  if (inner.length === 0 || brightness < MIN_PAPER_BRIGHTNESS) {
    return { state: "dark", coverage: 0, edgeSides: 0, brightness };
  }
  const floor = brightness * PAPER_RELATIVE;
  const coverage = inner.filter((value) => value >= floor).length / inner.length;
  const edgeSides = edgeContrasts(grid, region).filter(
    (contrast) => contrast !== null && contrast >= MIN_EDGE_CONTRAST,
  ).length;
  const ready = coverage >= MIN_COVERAGE && edgeSides >= MIN_EDGE_SIDES;
  return { state: ready ? "ready" : "searching", coverage, edgeSides, brightness };
}

/** 이전 격자와 비교한 움직임(칸 평균 밝기 차). 크기가 다르면 무한대(안정 판단 불가) */
export function gridMotion(previous: Grid | null, current: Grid): number {
  if (!previous || previous.cols !== current.cols || previous.rows !== current.rows) return Number.POSITIVE_INFINITY;
  let sum = 0;
  const count = current.cols * current.rows;
  for (let i = 0; i < count; i++) sum += Math.abs((current.data[i] ?? 0) - (previous.data[i] ?? 0));
  return count === 0 ? Number.POSITIVE_INFINITY : sum / count;
}

export type TrackerResult = {
  /** 지금 찍어야 한다 */
  fire: boolean;
  /** 가만히 있어야 하는 시간 중 지난 비율(0–1). 안내 표시에 쓴다 */
  progress: number;
};

/**
 * 종이가 테두리에 맞은 채 가만히 있으면 한 번 찍으라고 알린다.
 * 찍은 뒤에는 같은 종이를 계속 찍지 않도록 종이가 사라지거나 움직인 채 `rearmMs` 가 지나야 다시 찍는다.
 * 사용자가 직접 찍었을 때도 `lock()` 으로 같은 잠금을 건다.
 */
export class AutoCaptureTracker {
  private since: number | null = null;
  private locked = false;
  private lostSince: number | null = null;

  constructor(
    private readonly holdMs = HOLD_MS,
    private readonly rearmMs = REARM_MS,
    private readonly maxMotion = MAX_MOTION,
  ) {}

  update(ready: boolean, motion: number, now: number): TrackerResult {
    const steady = ready && motion <= this.maxMotion;
    if (this.locked) {
      // 종이가 맞은 채 가만히 있지 않은 상태가 이어져야 잠금을 푼다
      if (steady) this.lostSince = null;
      else {
        this.lostSince ??= now;
        if (now - this.lostSince >= this.rearmMs) {
          this.locked = false;
          this.lostSince = null;
        }
      }
      return { fire: false, progress: 0 };
    }
    if (!steady) {
      this.since = null;
      return { fire: false, progress: 0 };
    }
    this.since ??= now;
    const progress = Math.min(1, (now - this.since) / this.holdMs);
    if (progress < 1) return { fire: false, progress };
    this.since = null;
    this.locked = true;
    this.lostSince = null;
    return { fire: true, progress: 1 };
  }

  /** 직접 찍었다. 같은 종이를 곧바로 또 찍지 않게 한다 */
  lock(): void {
    this.locked = true;
    this.since = null;
    this.lostSince = null;
  }

  /** 찍지 못했다. 바로 다시 시도할 수 있게 잠금을 푼다 */
  unlock(): void {
    this.locked = false;
    this.since = null;
    this.lostSince = null;
  }
}
