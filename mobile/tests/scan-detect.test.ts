import { describe, expect, it } from "vitest";

import {
  analyzeGrid,
  AutoCaptureTracker,
  type Grid,
  gridMotion,
  guideRegion,
  HOLD_MS,
  MAX_MOTION,
  REARM_MS,
  sampleLuma,
} from "../src/lib/scan-detect";

const COLS = 36;
const ROWS = 48;
const REGION = { x: 6, y: 8, width: 24, height: 32 };

/** 배경 밝기 `bg` 위에 `paper` 영역을 `fill` 밝기로 채운 격자 */
function scene(bg: number, paper: { x: number; y: number; width: number; height: number } | null, fill: number): Grid {
  const data: number[] = [];
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const inside = paper && x >= paper.x && x < paper.x + paper.width && y >= paper.y && y < paper.y + paper.height;
      data.push(inside ? fill : bg);
    }
  }
  return { cols: COLS, rows: ROWS, data };
}

describe("analyzeGrid", () => {
  it("어두운 책상 위 종이가 테두리에 맞으면 준비됨", () => {
    expect(analyzeGrid(scene(50, REGION, 200), REGION).state).toBe("ready");
  });

  it("글자 줄이 섞여도 종이로 본다", () => {
    const grid = scene(50, REGION, 200);
    const data = Array.from(grid.data);
    for (let y = REGION.y + 3; y < REGION.y + REGION.height - 3; y += 3) {
      for (let x = REGION.x + 3; x < REGION.x + REGION.width - 3; x++) data[y * COLS + x] = 130;
    }
    expect(analyzeGrid({ ...grid, data }, REGION).state).toBe("ready");
  });

  it("종이가 테두리보다 작으면 찾는 중", () => {
    const small = { x: 10, y: 14, width: 16, height: 20 };
    expect(analyzeGrid(scene(50, small, 200), REGION).state).toBe("searching");
  });

  it("종이가 테두리보다 커서 바깥까지 밝으면(너무 가까움) 찾는 중", () => {
    const big = { x: 0, y: 0, width: COLS, height: ROWS };
    expect(analyzeGrid(scene(50, big, 200), REGION).state).toBe("searching");
  });

  it("전체가 어두우면 조명 부족", () => {
    expect(analyzeGrid(scene(20, REGION, 60), REGION).state).toBe("dark");
  });

  it("흰 책상처럼 종이와 배경이 비슷하면 판단하지 않는다", () => {
    expect(analyzeGrid(scene(190, REGION, 200), REGION).state).toBe("searching");
  });

  it("한 변이 손으로 가려져도 세 변이 맞으면 준비됨", () => {
    const grid = scene(50, REGION, 200);
    const data = Array.from(grid.data);
    // 위쪽 바깥 띠를 종이만큼 밝게(손·다른 종이)
    for (let y = REGION.y - 3; y < REGION.y; y++) {
      for (let x = REGION.x; x < REGION.x + REGION.width; x++) data[y * COLS + x] = 200;
    }
    expect(analyzeGrid({ ...grid, data }, REGION).state).toBe("ready");
  });

  it("두 변이 가려지면 준비되지 않음", () => {
    const grid = scene(50, REGION, 200);
    const data = Array.from(grid.data);
    for (let y = REGION.y - 3; y < REGION.y; y++) {
      for (let x = REGION.x; x < REGION.x + REGION.width; x++) data[y * COLS + x] = 200;
    }
    for (let y = REGION.y + REGION.height; y < REGION.y + REGION.height + 3; y++) {
      for (let x = REGION.x; x < REGION.x + REGION.width; x++) data[y * COLS + x] = 200;
    }
    expect(analyzeGrid({ ...grid, data }, REGION).state).toBe("searching");
  });
});

describe("gridMotion", () => {
  it("같은 장면이면 0, 비교할 이전 장이 없으면 무한대", () => {
    const grid = scene(50, REGION, 200);
    expect(gridMotion(grid, grid)).toBe(0);
    expect(gridMotion(null, grid)).toBe(Number.POSITIVE_INFINITY);
  });

  it("장면이 크게 바뀌면 움직임이 크다", () => {
    expect(gridMotion(scene(50, REGION, 200), scene(50, { ...REGION, x: 12 }, 200))).toBeGreaterThan(MAX_MOTION);
  });
});

describe("AutoCaptureTracker", () => {
  it("종이가 맞은 채 가만히 HOLD_MS 가 지나면 한 번 찍는다", () => {
    const tracker = new AutoCaptureTracker();
    expect(tracker.update(true, 0, 1000)).toEqual({ fire: false, progress: 0 });
    expect(tracker.update(true, 0, 1000 + HOLD_MS / 2).progress).toBeCloseTo(0.5);
    expect(tracker.update(true, 0, 1000 + HOLD_MS).fire).toBe(true);
  });

  it("흔들리면 시간을 다시 센다", () => {
    const tracker = new AutoCaptureTracker();
    tracker.update(true, 0, 0);
    tracker.update(true, MAX_MOTION + 1, HOLD_MS - 50);
    expect(tracker.update(true, 0, HOLD_MS).fire).toBe(false);
    expect(tracker.update(true, 0, HOLD_MS * 2).fire).toBe(true);
  });

  it("종이가 사라지면 시간을 다시 센다", () => {
    const tracker = new AutoCaptureTracker();
    tracker.update(true, 0, 0);
    tracker.update(false, 0, HOLD_MS - 10);
    expect(tracker.update(true, 0, HOLD_MS).fire).toBe(false);
  });

  it("찍은 뒤에는 같은 종이를 다시 찍지 않는다", () => {
    const tracker = new AutoCaptureTracker();
    tracker.update(true, 0, 0);
    expect(tracker.update(true, 0, HOLD_MS).fire).toBe(true);
    for (let t = HOLD_MS + 100; t < HOLD_MS + 10_000; t += 100) {
      expect(tracker.update(true, 0, t).fire).toBe(false);
    }
  });

  it("종이를 치우고 REARM_MS 가 지나면 다음 장을 찍는다", () => {
    const tracker = new AutoCaptureTracker();
    tracker.update(true, 0, 0);
    tracker.update(true, 0, HOLD_MS);
    const gone = HOLD_MS + 100;
    tracker.update(false, 0, gone);
    tracker.update(false, 0, gone + REARM_MS);
    tracker.update(true, 0, gone + REARM_MS + 50);
    expect(tracker.update(true, 0, gone + REARM_MS + 50 + HOLD_MS).fire).toBe(true);
  });

  it("직접 찍으면 잠기고, 실패하면 다시 풀린다", () => {
    const tracker = new AutoCaptureTracker();
    tracker.lock();
    tracker.update(true, 0, 0);
    expect(tracker.update(true, 0, HOLD_MS * 3).fire).toBe(false);
    tracker.unlock();
    tracker.update(true, 0, 10_000);
    expect(tracker.update(true, 0, 10_000 + HOLD_MS).fire).toBe(true);
  });
});

describe("sampleLuma", () => {
  it("줄 간격(bytesPerRow)이 가로보다 커도 칸 밝기를 구한다", () => {
    const width = 8;
    const height = 8;
    const bytesPerRow = 12;
    const plane = new Uint8Array(bytesPerRow * height);
    // 왼쪽 절반은 200, 오른쪽 절반은 40. 줄 끝의 남는 4바이트는 255 로 채워 읽으면 티가 난다
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < bytesPerRow; x++) plane[y * bytesPerRow + x] = x >= width ? 255 : x < 4 ? 200 : 40;
    }
    const out = sampleLuma(plane, width, height, bytesPerRow, 2, 2);
    expect(out).toEqual([200, 40, 200, 40]);
  });
});

describe("guideRegion", () => {
  it("화면의 안내 테두리를 격자 칸 영역으로 바꾼다", () => {
    const region = guideRegion(
      { x: 24, y: 160, width: 342, height: 480 },
      { width: 390, height: 844 },
      {
        cols: 36,
        rows: 48,
      },
    );
    expect(region.x).toBeGreaterThanOrEqual(0);
    expect(region.y).toBeGreaterThanOrEqual(0);
    expect(region.x + region.width).toBeLessThanOrEqual(36);
    expect(region.y + region.height).toBeLessThanOrEqual(48);
    // 화면이 세로로 길어 격자(3:4)의 양옆이 잘려 보이므로, 테두리는 격자 폭의 절반 이상을 차지한다
    expect(region.width).toBeGreaterThanOrEqual(18);
  });
});
