import { describe, expect, it } from "vitest";

import { A4_RATIO, guideFrame, photoCrop, scanResize } from "../src/lib/scan-geometry";

describe("문서 스캐너 안내 테두리", () => {
  it("화면 폭에 맞춘 A4 비율 테두리를 위·아래 막대 사이 가운데에 둔다", () => {
    const frame = guideFrame({ width: 390, height: 844 }, { top: 120, bottom: 200 });
    expect(frame.width).toBe(342);
    expect(frame.height).toBeCloseTo(342 * A4_RATIO);
    expect(frame.x).toBe(24);
    expect(frame.y + frame.height / 2).toBeCloseTo(120 + (844 - 320) / 2);
  });

  it("높이가 모자라면 높이에 맞춰 줄인다", () => {
    const frame = guideFrame({ width: 390, height: 600 }, { top: 100, bottom: 150 });
    expect(frame.height).toBe(350);
    expect(frame.width).toBeCloseTo(350 / A4_RATIO);
    expect(frame.x).toBeCloseTo((390 - frame.width) / 2);
  });
});

describe("찍은 사진에서 테두리만큼 잘라 내기", () => {
  it("화면을 꽉 채운(cover) 미리보기 기준으로 사진 좌표를 구한다", () => {
    // 화면 400x800, 사진 3000x4000 → 높이 기준 scale 0.2, 가로로 100px 씩 잘려 보인다
    const crop = photoCrop(
      { x: 50, y: 100, width: 300, height: 600 },
      { width: 400, height: 800 },
      { width: 3000, height: 4000 },
      0,
    );
    expect(crop).toEqual({ x: 750, y: 500, width: 1500, height: 3000 });
  });

  it("여유를 두고 자르되 사진 밖으로 나가지 않는다", () => {
    const crop = photoCrop(
      { x: 0, y: 0, width: 400, height: 800 },
      { width: 400, height: 800 },
      { width: 400, height: 800 },
    );
    expect(crop).toEqual({ x: 0, y: 0, width: 400, height: 800 });
  });

  it("긴 변이 너무 크면 비율을 지켜 줄이고, 작으면 그대로 둔다", () => {
    expect(scanResize({ width: 3000, height: 4000 })).toEqual({ width: 1500, height: 2000 });
    expect(scanResize({ width: 1200, height: 1600 })).toBeNull();
  });
});
