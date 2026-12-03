import { describe, expect, it } from "vitest";

import {
  boundaryBounds,
  dongBoundary,
  sampleBoundaryResponse,
  toDongBoundary,
  easeInOutCubic,
  isInsideBoundary,
  lerpRing,
  mainRing,
  MORPH_POINTS,
  radialCircle,
  resampleRing,
  zoomToFit,
} from "@/lib/dong-boundary";
import { NEIGHBORHOODS } from "@/lib/mock/startup/data";

describe("행정동 경계 (상권 지도 행정동 탭, 프로토타입 정적 파일)", () => {
  it("예시 상권 6곳의 경계가 모두 있고 출처·기준일을 함께 준다", () => {
    for (const area of NEIGHBORHOODS) {
      const boundary = dongBoundary(area.dongCode);
      expect(boundary, area.name).not.toBeNull();
      expect(boundary?.source).toContain("CC BY 4.0");
      expect(boundary?.version).toBe("2026-10-01");
    }
  });

  // 예시 데이터의 강동 성내2동 기준점(37.5305, 127.1292)은 실제 경계로는 바로 아래 성내1동에 있다.
  // 경계는 공식 자료가 맞고 예시 기준점이 조금 어긋났다. 예시 데이터를 고칠 때 이 예외를 지운다
  const KNOWN_OFF_CENTER = new Set(["11740650"]);

  it("예시 상권의 기준점은 그 행정동 경계 안이다 (알려진 예시 데이터 어긋남 제외)", () => {
    for (const area of NEIGHBORHOODS.filter((item) => !KNOWN_OFF_CENTER.has(item.dongCode))) {
      const boundary = dongBoundary(area.dongCode)!;
      expect(isInsideBoundary({ lat: area.lat, lng: area.lng }, boundary), area.name).toBe(true);
    }
  });

  it("다른 동의 기준점은 경계 밖이다", () => {
    const gongdeok = NEIGHBORHOODS.find((area) => area.dongCode === "11440565")!;
    const yeoksam = dongBoundary("11680640")!;
    expect(isInsideBoundary({ lat: gongdeok.lat, lng: gongdeok.lng }, yeoksam)).toBe(false);
  });

  it("지도를 맞출 사각형은 경계를 모두 담는다", () => {
    const boundary = dongBoundary("11440565")!;
    const box = boundaryBounds(boundary);
    for (const point of boundary.polygons.flatMap((polygon) => polygon[0] ?? [])) {
      expect(point.lat).toBeGreaterThanOrEqual(box.south);
      expect(point.lat).toBeLessThanOrEqual(box.north);
      expect(point.lng).toBeGreaterThanOrEqual(box.west);
      expect(point.lng).toBeLessThanOrEqual(box.east);
    }
  });

  it("경계 자료가 없는 동은 null", () => {
    expect(dongBoundary("99999999")).toBeNull();
  });
});

describe("반경 원 ↔ 행정동 경계 전환", () => {
  const boundary = dongBoundary("11440710")!;
  const center = { lat: 37.5616, lng: 126.9248 };

  it("경계를 같은 개수의 점으로 다시 찍는다", () => {
    const ring = resampleRing(mainRing(boundary), MORPH_POINTS);
    expect(ring).toHaveLength(MORPH_POINTS);
  });

  it("원 위의 점은 중심에서 반경만큼 떨어져 있고, 경계 점과 같은 방향이다", () => {
    const ring = resampleRing(mainRing(boundary));
    const circle = radialCircle(ring, center, 500);
    const meters = (p: { lat: number; lng: number }) =>
      Math.hypot(
        (p.lat - center.lat) * 111_320,
        (p.lng - center.lng) * 111_320 * Math.cos((center.lat * Math.PI) / 180),
      );
    for (const [i, point] of circle.entries()) {
      expect(meters(point)).toBeCloseTo(500, 0);
      const a = Math.atan2(ring[i]!.lat - center.lat, ring[i]!.lng - center.lng);
      const b = Math.atan2(point.lat - center.lat, point.lng - center.lng);
      expect(Math.abs(a - b)).toBeLessThan(1e-6);
    }
  });

  it("전환 중간 모양은 처음과 끝 사이이고, 곡선은 0에서 시작해 1에서 끝난다", () => {
    const from = [{ lat: 0, lng: 0 }];
    const to = [{ lat: 2, lng: 4 }];
    expect(lerpRing(from, to, 0.5)).toEqual([{ lat: 1, lng: 2 }]);
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
  });

  it("경계가 화면에 다 들어오는 배율을 구하고, 화면이 넓을수록 더 확대한다", () => {
    const box = boundaryBounds(boundary);
    const small = zoomToFit(box, { width: 300, height: 300 });
    const large = zoomToFit(box, { width: 1200, height: 1200 });
    expect(Number.isInteger(small)).toBe(true);
    expect(large).toBeGreaterThan(small);
    expect(small).toBeGreaterThanOrEqual(12);
    expect(large).toBeLessThanOrEqual(21);
  });
});

describe("경계 API(A38) 응답 변환 (SCRUM-305)", () => {
  it("GeoJSON [경도, 위도] 를 위경도 점으로 바꾸고 출처·기준일을 그대로 옮긴다", () => {
    const boundary = toDongBoundary({
      dong_code: "11110515",
      dong_name: "청운효자동",
      gu_name: "종로구",
      boundary_version: "2026-10-01",
      source: "통계청 SGIS 행정동 경계 (CC BY 4.0)",
      boundary: {
        type: "MultiPolygon",
        coordinates: [
          [
            [
              [126.969, 37.584],
              [126.975, 37.584],
              [126.975, 37.589],
              [126.969, 37.584],
            ],
          ],
        ],
      },
    });
    expect(boundary.dongCode).toBe("11110515");
    expect(boundary.name).toBe("서울특별시 종로구 청운효자동");
    expect(boundary.version).toBe("2026-10-01");
    expect(boundary.source).toContain("CC BY 4.0");
    expect(boundary.polygons[0]![0]![0]).toEqual({ lat: 37.584, lng: 126.969 });
  });

  it("예시 응답은 정적 6곳과 같은 경계를 A38 형식으로 준다", () => {
    const response = sampleBoundaryResponse("11440565")!;
    expect(response.dong_name).toBe("공덕동");
    expect(response.gu_name).toBe("마포구");
    expect(toDongBoundary(response)).toEqual(dongBoundary("11440565"));
    expect(sampleBoundaryResponse("99999999")).toBeNull();
  });
});
