import { describe, expect, it } from "vitest";

import { SAMPLE_PLACES } from "@/lib/address/sample-places";
import { matchSampleNeighborhood } from "@/lib/diagnose-location";
import { NEIGHBORHOODS } from "@/lib/mock/startup/data";

describe("matchSampleNeighborhood", () => {
  it("구·동 이름이 같은 예시 동네를 찾는다", () => {
    const matched = matchSampleNeighborhood({ guName: "마포구", dongName: "서교동" }, NEIGHBORHOODS);
    expect(matched?.shortName).toBe("서교동");
  });

  it("동 이름이 같아도 구가 다르면 찾지 않는다", () => {
    expect(matchSampleNeighborhood({ guName: "종로구", dongName: "서교동" }, NEIGHBORHOODS)).toBeNull();
  });

  it("예시 데이터가 없는 동은 null 이다", () => {
    expect(matchSampleNeighborhood({ guName: "종로구", dongName: "사직동" }, NEIGHBORHOODS)).toBeNull();
  });

  it("예시 주소 목록에서 진단할 수 있는 곳이 하나 이상 있다", () => {
    const supported = SAMPLE_PLACES.flatMap((place) => (place.region ? [place.region] : [])).filter((region) =>
      matchSampleNeighborhood({ guName: region.gu_name, dongName: region.dong_name }, NEIGHBORHOODS),
    );
    expect(supported.map((r) => r.dong_name)).toEqual(expect.arrayContaining(["서교동", "역삼1동"]));
  });
});
