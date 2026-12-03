import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/errors";
import * as regions from "@/lib/api/regions";
import { sampleBoundaryResponse } from "@/lib/dong-boundary";
import { loadDongBoundary, peekDongBoundary, resetDongBoundaryCache } from "@/lib/dong-boundary-loader";

const GONGDEOK = "11440565";

afterEach(() => {
  vi.restoreAllMocks();
  resetDongBoundaryCache();
});

describe("행정동 경계 로더 (SCRUM-305)", () => {
  it("받은 경계를 동 코드별로 캐시해 같은 동은 다시 받지 않는다", async () => {
    const spy = vi.spyOn(regions, "getRegionBoundary").mockResolvedValue(sampleBoundaryResponse(GONGDEOK)!);
    expect(peekDongBoundary(GONGDEOK)).toBeNull();
    const first = await loadDongBoundary(GONGDEOK);
    const second = await loadDongBoundary(GONGDEOK);
    expect(second).toBe(first);
    expect(peekDongBoundary(GONGDEOK)).toBe(first);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("진행 중인 같은 동 요청은 하나를 나눠 쓴다", async () => {
    const spy = vi.spyOn(regions, "getRegionBoundary").mockResolvedValue(sampleBoundaryResponse(GONGDEOK)!);
    const [a, b] = await Promise.all([loadDongBoundary(GONGDEOK), loadDongBoundary(GONGDEOK)]);
    expect(a).toBe(b);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("실패는 캐시하지 않아 다시 열면 다시 받는다", async () => {
    const spy = vi
      .spyOn(regions, "getRegionBoundary")
      .mockRejectedValueOnce(new ApiError("server", 500, "internal_error"))
      .mockResolvedValueOnce(sampleBoundaryResponse(GONGDEOK)!);
    await expect(loadDongBoundary(GONGDEOK)).rejects.toBeInstanceOf(ApiError);
    expect(peekDongBoundary(GONGDEOK)).toBeNull();
    await expect(loadDongBoundary(GONGDEOK)).resolves.toMatchObject({ dongCode: GONGDEOK });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("예시 응답 모드: 정적 6곳은 받고 그 밖의 동은 404, 형식이 틀리면 422", async () => {
    await expect(loadDongBoundary(GONGDEOK)).resolves.toMatchObject({ dongCode: GONGDEOK });
    await expect(loadDongBoundary("99999999")).rejects.toMatchObject({ kind: "not_found", status: 404 });
    await expect(loadDongBoundary("abc")).rejects.toMatchObject({ kind: "validation", status: 422 });
  });
});
