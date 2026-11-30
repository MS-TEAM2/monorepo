import { describe, expect, it, vi } from "vitest";

import { lookupRegion, resolveSampleMapRegion, withRegion } from "@/lib/map-region";
import { INITIAL_PIN, NEIGHBORHOODS } from "@/lib/mock/startup/data";

const GONGDEOK = NEIGHBORHOODS[0]!;
const found = (dong_name: string, gu_name: string) => async () => ({
  dong_code: "1117061000",
  dong_name,
  gu_name,
  supported: true,
});

describe("지도에서 누른 곳의 행정동을 관심 상권 이름으로 (SCRUM-219)", () => {
  it("이름만 바꾸고 지도 기준점·예시 데이터 코드는 예시 동 것을 둔다", () => {
    const n = withRegion(GONGDEOK, { dongName: "효창동", guName: "용산구" });
    expect(n.shortName).toBe("효창동");
    expect(n.name).toBe("용산 효창동");
    expect(n.addr).toBe("서울 용산구 효창동");
    expect([n.lat, n.lng, n.dongCode]).toEqual([GONGDEOK.lat, GONGDEOK.lng, GONGDEOK.dongCode]);
  });

  it("같은 동이면 예시 동을 그대로 쓴다", () => {
    expect(withRegion(GONGDEOK, { dongName: GONGDEOK.shortName, guName: GONGDEOK.gu })).toBe(GONGDEOK);
  });

  it("누른 위치를 위경도로 바꿔 A04 에 묻고 그 동 이름을 쓴다", async () => {
    const resolve = vi.fn(found("효창동", "용산구"));
    const result = await lookupRegion(GONGDEOK, INITIAL_PIN, resolve);
    expect(resolve).toHaveBeenCalledWith(expect.closeTo(GONGDEOK.lat, 3), expect.closeTo(GONGDEOK.lng, 3));
    expect(result.kind === "found" && result.neighborhood.shortName).toBe("효창동");
  });

  it("서울 밖이면 outside, A04 오류면 failed", async () => {
    const outside = async () => ({ dong_code: null, dong_name: null, gu_name: null, supported: false });
    expect(await lookupRegion(GONGDEOK, INITIAL_PIN, outside)).toEqual({ kind: "outside" });
    const broken = async () => {
      throw new Error("503");
    };
    expect(await lookupRegion(GONGDEOK, INITIAL_PIN, broken)).toEqual({ kind: "failed" });
  });

  it("예시 응답 모드는 가까운 예시 동 이름으로 답한다", async () => {
    const yeonnam = NEIGHBORHOODS[1]!;
    await expect(resolveSampleMapRegion(yeonnam.lat, yeonnam.lng)).resolves.toMatchObject({
      dong_name: yeonnam.shortName,
      supported: true,
    });
    await expect(resolveSampleMapRegion(35.1796, 129.0756)).rejects.toThrow();
  });
});
