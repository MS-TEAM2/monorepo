import { describe, expect, it, vi } from "vitest";

import {
  createKakaoGeocoder,
  fromKakaoAddress,
  fromKakaoPlace,
  mergeCandidates,
  sampleGeocoder,
  type GeocodeResult,
} from "@/lib/address/geocoder";
import type { KakaoAddress, KakaoCoordAddress, KakaoPlace, KakaoServices, KakaoStatus } from "@/lib/kakao-sdk";

const ADDRESS: KakaoAddress = {
  address_name: "서울 마포구 공덕동 256",
  x: "126.9516",
  y: "37.5443",
  address: { address_name: "서울 마포구 공덕동 256", region_1depth_name: "서울" },
  road_address: {
    address_name: "서울 마포구 마포대로 92",
    region_1depth_name: "서울",
    building_name: "효성해링턴스퀘어",
  },
};

function place(name: string, address: string, x = "126.95", y = "37.54"): KakaoPlace {
  return {
    id: name,
    place_name: name,
    category_name: "교통,수송 > 지하철,전철 > 수도권5호선",
    address_name: address,
    road_address_name: "",
    x,
    y,
  };
}

type Reply<T> = { result: T[]; status: KakaoStatus };

function fakeServices({
  addresses = { result: [], status: "ZERO_RESULT" },
  places = { result: [], status: "ZERO_RESULT" },
  coord = { result: [], status: "ZERO_RESULT" },
}: {
  addresses?: Reply<KakaoAddress>;
  places?: Reply<KakaoPlace>;
  coord?: Reply<KakaoCoordAddress>;
}) {
  const addressSearch = vi.fn((_q: string, cb: (r: KakaoAddress[], s: KakaoStatus) => void) =>
    cb(addresses.result, addresses.status),
  );
  const keywordSearch = vi.fn((_q: string, cb: (r: KakaoPlace[], s: KakaoStatus) => void) =>
    cb(places.result, places.status),
  );
  const coord2Address = vi.fn((_x: number, _y: number, cb: (r: KakaoCoordAddress[], s: KakaoStatus) => void) =>
    cb(coord.result, coord.status),
  );
  const services: KakaoServices = {
    Geocoder: class {
      addressSearch = addressSearch;
      coord2Address = coord2Address;
    },
    Places: class {
      keywordSearch = keywordSearch;
    },
  };
  return { load: async () => services, addressSearch, keywordSearch, coord2Address };
}

describe("카카오 결과 변환", () => {
  it("주소는 도로명을 쓰고 지번을 detail 로, 좌표는 x=경도·y=위도로 바꾼다", () => {
    expect(fromKakaoAddress(ADDRESS)).toEqual({
      kind: "address",
      address: "서울 마포구 마포대로 92",
      detail: "서울 마포구 공덕동 256",
      lat: 37.5443,
      lng: 126.9516,
    });
  });

  it("도로명이 없으면 지번만 쓴다", () => {
    expect(fromKakaoAddress({ ...ADDRESS, road_address: null })).toEqual({
      kind: "address",
      address: "서울 마포구 공덕동 256",
      lat: 37.5443,
      lng: 126.9516,
    });
  });

  it("상호는 이름·분류 마지막 단계·주소를 쓴다", () => {
    expect(fromKakaoPlace(place("공덕역 5호선", "서울 마포구 도화동 179"))).toEqual({
      kind: "place",
      name: "공덕역 5호선",
      detail: "수도권5호선",
      address: "서울 마포구 도화동 179",
      lat: 37.54,
      lng: 126.95,
    });
  });

  it("좌표가 숫자가 아니면 버린다", () => {
    expect(fromKakaoAddress({ ...ADDRESS, x: "" + "abc" })).toBeNull();
    expect(fromKakaoPlace(place("x", "서울", "abc"))).toBeNull();
  });
});

describe("후보 합치기", () => {
  const a = (address: string): GeocodeResult => ({ kind: "address", address, lat: 0, lng: 0 });
  const p = (name: string, address: string): GeocodeResult => ({ kind: "place", name, address, lat: 0, lng: 0 });

  it("주소를 먼저, 상호를 뒤에 두고 각각 서울을 앞에 둔다", () => {
    const merged = mergeCandidates(
      [a("경기 성남시 1"), a("서울 중구 1")],
      [p("판교점", "경기 성남시 2"), p("명동점", "서울 중구 2")],
    );
    expect(merged.map((m) => m.name ?? m.address)).toEqual(["서울 중구 1", "경기 성남시 1", "명동점", "판교점"]);
  });

  it("최대 10개, 같은 후보는 하나만", () => {
    const places = Array.from({ length: 15 }, (_, i) => p(`가게${i}`, `서울 중구 ${i}`));
    expect(mergeCandidates([a("서울 중구 1"), a("서울 중구 1")], places)).toHaveLength(10);
    expect(mergeCandidates([a("서울 중구 1"), a("서울 중구 1")], []).length).toBe(1);
  });
});

describe("카카오 검색기", () => {
  it("주소 검색과 키워드 검색을 함께 불러 합친다", async () => {
    const fake = fakeServices({
      addresses: { result: [ADDRESS], status: "OK" },
      places: { result: [place("공덕역", "서울 마포구 도화동 179")], status: "OK" },
    });
    const results = await createKakaoGeocoder(fake.load).search(" 공덕 ");
    expect(fake.addressSearch).toHaveBeenCalledWith("공덕", expect.any(Function), { size: 10 });
    expect(fake.keywordSearch).toHaveBeenCalledWith("공덕", expect.any(Function), { size: 15 });
    expect(results.map((r) => r.kind)).toEqual(["address", "place"]);
  });

  it("두 글자 미만이면 부르지 않는다", async () => {
    const fake = fakeServices({});
    expect(await createKakaoGeocoder(fake.load).search("공")).toEqual([]);
    expect(fake.addressSearch).not.toHaveBeenCalled();
  });

  it("결과 없음은 빈 배열, 한쪽만 실패하면 다른 쪽을 쓴다", async () => {
    expect(await createKakaoGeocoder(fakeServices({}).load).search("없는곳")).toEqual([]);
    const half = fakeServices({
      addresses: { result: [ADDRESS], status: "OK" },
      places: { result: [], status: "ERROR" },
    });
    expect(await createKakaoGeocoder(half.load).search("공덕")).toHaveLength(1);
  });

  it("둘 다 실패하거나 SDK 를 못 불러오면 실패다", async () => {
    const broken = fakeServices({
      addresses: { result: [], status: "ERROR" },
      places: { result: [], status: "ERROR" },
    });
    await expect(createKakaoGeocoder(broken.load).search("공덕")).rejects.toThrow();
    await expect(createKakaoGeocoder(() => Promise.reject(new Error("load"))).search("공덕")).rejects.toThrow();
  });

  it("취소된 요청의 결과는 버린다", async () => {
    const fake = fakeServices({ addresses: { result: [ADDRESS], status: "OK" } });
    const controller = new AbortController();
    controller.abort();
    await expect(createKakaoGeocoder(fake.load).search("공덕", controller.signal)).rejects.toThrow();
  });

  it("좌표→주소는 도로명, 없으면 지번, 못 얻으면 null", async () => {
    const both = fakeServices({
      coord: {
        result: [
          {
            road_address: { address_name: "서울 마포구 마포대로 92" },
            address: { address_name: "서울 마포구 공덕동 256" },
          },
        ],
        status: "OK",
      },
    });
    expect(await createKakaoGeocoder(both.load).reverse(37.5443, 126.9516)).toBe("서울 마포구 마포대로 92");
    expect(both.coord2Address).toHaveBeenCalledWith(126.9516, 37.5443, expect.any(Function));
    const jibun = fakeServices({
      coord: { result: [{ road_address: null, address: { address_name: "서울 마포구 공덕동 256" } }], status: "OK" },
    });
    expect(await createKakaoGeocoder(jibun.load).reverse(37.5, 126.9)).toBe("서울 마포구 공덕동 256");
    expect(await createKakaoGeocoder(fakeServices({}).load).reverse(37.5, 126.9)).toBeNull();
    const failed = fakeServices({ coord: { result: [], status: "ERROR" } });
    expect(await createKakaoGeocoder(failed.load).reverse(37.5, 126.9)).toBeNull();
  });

  it("예시 검색기는 주소 후보만 주고 좌표→주소는 null 이다", async () => {
    expect((await sampleGeocoder.search("홍대"))[0]?.kind).toBe("address");
    expect(await sampleGeocoder.reverse(37.5, 126.9)).toBeNull();
  });
});
