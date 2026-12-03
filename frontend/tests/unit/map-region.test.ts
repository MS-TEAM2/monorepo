import { describe, expect, it, vi } from "vitest";

import {
  areaLabel,
  candidateLabel,
  fallbackPinAddress,
  lookupRegion,
  resolveSampleMapRegion,
  withRegion,
} from "@/lib/map-region";
import { peekDongCodeAt } from "@/lib/dong-at-point";
import { INITIAL_PIN, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import { mapPointToLatLng } from "@/lib/mock/startup/geo";

const GONGDEOK = NEIGHBORHOODS[0]!;
const noAddress = async () => null;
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
    const result = await lookupRegion(GONGDEOK, INITIAL_PIN, { resolve, reverse: noAddress });
    expect(resolve).toHaveBeenCalledWith(expect.closeTo(GONGDEOK.lat, 3), expect.closeTo(GONGDEOK.lng, 3));
    expect(result.kind === "found" && result.neighborhood.shortName).toBe("효창동");
  });

  it("A04 로 찾은 동 코드를 그 자리에 기억해 지도가 예시 동 대신 그 동 경계를 그리게 한다 (SCRUM-305)", async () => {
    await lookupRegion(GONGDEOK, INITIAL_PIN, { resolve: found("효창동", "용산구"), reverse: noAddress });
    const at = mapPointToLatLng(INITIAL_PIN, GONGDEOK);
    expect(peekDongCodeAt(at.lat, at.lng)).toBe("1117061000");
  });

  it("서울 밖이면 outside, A04 오류면 failed", async () => {
    const outside = async () => ({ dong_code: null, dong_name: null, gu_name: null, supported: false });
    expect(await lookupRegion(GONGDEOK, INITIAL_PIN, { resolve: outside, reverse: noAddress })).toEqual({
      kind: "outside",
    });
    const broken = async () => {
      throw new Error("503");
    };
    expect(await lookupRegion(GONGDEOK, INITIAL_PIN, { resolve: broken, reverse: noAddress })).toEqual({
      kind: "failed",
    });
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

describe("고른 위치의 주소 (SCRUM-94)", () => {
  it("길게 누른 위치는 좌표→주소 변환으로 주소를 얻는다", async () => {
    const reverse = vi.fn(async () => "서울 용산구 효창원로 177");
    const result = await lookupRegion(GONGDEOK, INITIAL_PIN, { resolve: found("효창동", "용산구"), reverse });
    expect(reverse).toHaveBeenCalledWith(expect.closeTo(GONGDEOK.lat, 3), expect.closeTo(GONGDEOK.lng, 3));
    expect(result.kind === "found" && result.neighborhood.pinAddress).toBe("서울 용산구 효창원로 177");
  });

  it("주소를 얻지 못하면 `행정동명 선택 위치`로 둔다", async () => {
    for (const reverse of [noAddress, async () => Promise.reject(new Error("카카오 오류"))]) {
      const result = await lookupRegion(GONGDEOK, INITIAL_PIN, { resolve: found("효창동", "용산구"), reverse });
      expect(result.kind === "found" && result.neighborhood.pinAddress).toBe("용산 효창동 선택 위치");
    }
    expect(fallbackPinAddress({ name: "마포 공덕동" })).toBe("마포 공덕동 선택 위치");
  });

  it("검색으로 고른 주소가 있으면 좌표→주소 변환을 부르지 않는다", async () => {
    const reverse = vi.fn(noAddress);
    const result = await lookupRegion(GONGDEOK, INITIAL_PIN, {
      address: "서울 마포구 마포대로 92",
      resolve: found("공덕동", "마포구"),
      reverse,
    });
    expect(reverse).not.toHaveBeenCalled();
    expect(result.kind === "found" && result.neighborhood.pinAddress).toBe("서울 마포구 마포대로 92");
  });
});

describe("검색 후보로 고른 관심 상권 이름 (SCRUM-94)", () => {
  it("상호는 상호명, 주소는 `서울 OO구`를 뗀 주소를 쓴다", () => {
    expect(candidateLabel({ kind: "place", name: "하루필름 연남점", address: "서울 마포구 동교로46길 40" })).toBe(
      "하루필름 연남점",
    );
    expect(candidateLabel({ kind: "address", address: "서울 마포구 연남동" })).toBe("연남동");
    expect(candidateLabel({ kind: "address", address: "서울 마포구 마포대로 92" })).toBe("마포대로 92");
    expect(candidateLabel({ kind: "address", address: "경기 성남시 분당구 판교역로 166" })).toBe(
      "경기 성남시 분당구 판교역로 166",
    );
  });

  it("이름이 있으면 관심 상권에 그 이름을, 없으면 행정동 이름을 보여 준다", () => {
    expect(areaLabel({ shortName: "연남동", pinLabel: "하루필름 연남점" })).toBe("하루필름 연남점");
    expect(areaLabel({ shortName: "연남동" })).toBe("연남동");
  });

  it("검색으로 고르면 이름을 붙이고, 지도에서 다시 고르면 이전 이름을 지운다", async () => {
    const picked = await lookupRegion(GONGDEOK, INITIAL_PIN, {
      address: "서울 마포구 동교로46길 40",
      label: "하루필름 연남점",
      resolve: found("연남동", "마포구"),
      reverse: noAddress,
    });
    expect(picked.kind === "found" && picked.neighborhood.pinLabel).toBe("하루필름 연남점");
    if (picked.kind !== "found") return;
    const again = await lookupRegion(picked.neighborhood, INITIAL_PIN, {
      resolve: found("연남동", "마포구"),
      reverse: noAddress,
    });
    expect(again.kind === "found" && again.neighborhood.pinLabel).toBeUndefined();
  });
});
