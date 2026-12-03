import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/errors";
import * as regions from "@/lib/api/regions";
import { dongCodeAt, peekDongCodeAt, prefetchDongBoundaryAt, resetDongAtPointCache } from "@/lib/dong-at-point";
import { sampleBoundaryResponse } from "@/lib/dong-boundary";
import { peekDongBoundary, resetDongBoundaryCache } from "@/lib/dong-boundary-loader";

const GONGDEOK = { lat: 37.5446, lng: 126.9517, code: "11440565" };
const resolved = { dong_code: GONGDEOK.code, dong_name: "공덕동", gu_name: "마포구", supported: true };

afterEach(() => {
  vi.restoreAllMocks();
  resetDongAtPointCache();
  resetDongBoundaryCache();
});

describe("길게 누르는 동안 행정동 미리 받기 (SCRUM-305)", () => {
  it("한 번 알아낸 지점은 다시 묻지 않고, 좌표 변환 오차(1m 미만)는 같은 지점으로 본다", async () => {
    const spy = vi.spyOn(regions, "resolveRegion").mockResolvedValue(resolved);
    expect(peekDongCodeAt(GONGDEOK.lat, GONGDEOK.lng)).toBeUndefined();
    await dongCodeAt(GONGDEOK.lat, GONGDEOK.lng);
    expect(peekDongCodeAt(GONGDEOK.lat + 0.000001, GONGDEOK.lng - 0.000001)).toBe(GONGDEOK.code);
    await dongCodeAt(GONGDEOK.lat, GONGDEOK.lng);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("서울 밖은 null 로 기억한다", async () => {
    vi.spyOn(regions, "resolveRegion").mockResolvedValue({
      dong_code: null,
      dong_name: null,
      gu_name: null,
      supported: false,
    });
    await expect(dongCodeAt(35.1, 129.0)).resolves.toBeNull();
    expect(peekDongCodeAt(35.1, 129.0)).toBeNull();
  });

  it("미리 받기는 동과 경계를 함께 캐시에 넣는다", async () => {
    vi.spyOn(regions, "resolveRegion").mockResolvedValue(resolved);
    vi.spyOn(regions, "getRegionBoundary").mockResolvedValue(sampleBoundaryResponse(GONGDEOK.code)!);
    await prefetchDongBoundaryAt(GONGDEOK.lat, GONGDEOK.lng);
    expect(peekDongCodeAt(GONGDEOK.lat, GONGDEOK.lng)).toBe(GONGDEOK.code);
    expect(peekDongBoundary(GONGDEOK.code)?.dongCode).toBe(GONGDEOK.code);
  });

  it("미리 받기가 실패해도 오류를 던지지 않고, 실패는 캐시하지 않는다", async () => {
    const spy = vi.spyOn(regions, "resolveRegion").mockRejectedValue(new ApiError("network", null));
    await expect(prefetchDongBoundaryAt(GONGDEOK.lat, GONGDEOK.lng)).resolves.toBeUndefined();
    expect(peekDongCodeAt(GONGDEOK.lat, GONGDEOK.lng)).toBeUndefined();
    await prefetchDongBoundaryAt(GONGDEOK.lat, GONGDEOK.lng);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
