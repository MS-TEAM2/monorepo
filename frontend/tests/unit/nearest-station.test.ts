import { beforeEach, describe, expect, it, vi } from "vitest";

import { SAMPLE_PLACES } from "@/lib/address/sample-places";
import { ApiError } from "@/lib/api/errors";
import type { NearestStation } from "@/lib/api/stations";
import { NEIGHBORHOODS } from "@/lib/mock/startup/data";
import { sampleNearestStation } from "@/lib/mock/stations";
import type { Store } from "@/lib/mock/startup/types";
import {
  clearNearestStationCache,
  loadNearestStation,
  nearestStationLine,
  peekNearestStation,
  stationLabel,
  stationQueryPoint,
} from "@/lib/nearest-station";

const CITY_HALL: NearestStation = { name: "시청", lines: ["1호선", "2호선"], distance_m: 230, walk_minutes: 4 };

const ACTIVE: Store = {
  id: "general:1",
  status: "active",
  name: "가게",
  categoryLabel: "카페",
  licenseYear: 2020,
  openedWithin1y: false,
  x: 0,
  y: 0,
  lat: 37.566,
  lng: 126.978,
};

describe("stationLabel", () => {
  it("역으로 끝나지 않으면 붙이고 끝나면 그대로 둔다", () => {
    expect(stationLabel("시청")).toBe("시청역");
    expect(stationLabel("서울역")).toBe("서울역");
    expect(stationLabel(" 종각 ")).toBe("종각역");
  });

  it("괄호 부제는 빼고 본 이름에 역을 붙인다(실제 역사마스터 이름)", () => {
    expect(stationLabel("양재(서초구청)")).toBe("양재역");
    expect(stationLabel("남한산성입구(성남법원.검찰청)")).toBe("남한산성입구역");
    expect(stationLabel("아라(북부법원?검찰청)")).toBe("아라역");
    expect(stationLabel("4.19민주묘지")).toBe("4.19민주묘지역");
    expect(stationLabel("서울")).toBe("서울역");
  });
});

describe("nearestStationLine", () => {
  it("역·거리·도보 분을 한 줄로 만든다", () => {
    expect(nearestStationLine(CITY_HALL)).toEqual({
      label: "시청역",
      detail: "230m · 도보 약 4분",
      text: "시청역 · 230m · 도보 약 4분",
    });
  });

  it("천 단위 쉼표를 넣는다", () => {
    expect(nearestStationLine({ ...CITY_HALL, distance_m: 1000, walk_minutes: 15 })?.text).toBe(
      "시청역 · 1,000m · 도보 약 15분",
    );
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["빈 이름", { ...CITY_HALL, name: "  " }],
    ["음수 거리", { ...CITY_HALL, distance_m: -1 }],
    ["숫자 아닌 거리", { ...CITY_HALL, distance_m: Number.NaN }],
    ["0분", { ...CITY_HALL, walk_minutes: 0 }],
  ])("%s 이면 줄을 숨긴다(null)", (_, station) => {
    expect(nearestStationLine(station as NearestStation | null | undefined)).toBeNull();
  });
});

describe("stationQueryPoint", () => {
  it("영업 매장의 좌표를 준다", () => {
    expect(stationQueryPoint(ACTIVE)).toEqual({ lat: 37.566, lng: 126.978 });
  });

  it("폐업 매장은 부르지 않는다", () => {
    expect(
      stationQueryPoint({ id: "general:2", status: "closed_1y", name: "김*천국", categoryLabel: "한식", x: 0, y: 0 }),
    ).toBeNull();
  });

  it("좌표가 없는 예시 매장은 부르지 않는다", () => {
    expect(stationQueryPoint({ ...ACTIVE, lat: undefined, lng: undefined })).toBeNull();
  });
});

describe("loadNearestStation", () => {
  const point = { lat: 37.566, lng: 126.978 };

  beforeEach(() => clearNearestStationCache());

  it("응답의 역을 한 줄로 바꾸고 좌표와 취소 신호를 넘긴다", async () => {
    const fetchStation = vi.fn().mockResolvedValue({ station: CITY_HALL });
    const signal = new AbortController().signal;

    await expect(loadNearestStation(point, { signal, fetchStation })).resolves.toMatchObject({
      status: "found",
      line: { text: "시청역 · 230m · 도보 약 4분" },
    });
    expect(fetchStation).toHaveBeenCalledWith(point, signal);
  });

  it("역이 없으면(null) 역 없음이다", async () => {
    const fetchStation = vi.fn().mockResolvedValue({ station: null });
    await expect(loadNearestStation(point, { fetchStation })).resolves.toEqual({ status: "none" });
  });

  it.each([
    ["서울 밖 400", new ApiError("validation", 400, "out_of_service_area")],
    ["서버 503", new ApiError("server", 503, "service_unavailable")],
    ["취소", new DOMException("aborted", "AbortError")],
  ])("%s 이면 오류 없이 실패로 끝낸다", async (_, error) => {
    const fetchStation = vi.fn().mockRejectedValue(error);
    await expect(loadNearestStation(point, { fetchStation })).resolves.toEqual({ status: "failed" });
  });

  it("한 번 불러온 좌표는 기억해 두고 다시 부르지 않는다", async () => {
    const fetchStation = vi.fn().mockResolvedValue({ station: CITY_HALL });
    expect(peekNearestStation(point)).toBeUndefined();

    const first = await loadNearestStation(point, { fetchStation });
    expect(peekNearestStation(point)).toEqual(first);
    await expect(loadNearestStation(point, { fetchStation })).resolves.toEqual(first);
    expect(fetchStation).toHaveBeenCalledTimes(1);
  });

  it("역 없음도 기억한다", async () => {
    const fetchStation = vi.fn().mockResolvedValue({ station: null });
    await loadNearestStation(point, { fetchStation });
    await loadNearestStation(point, { fetchStation });
    expect(fetchStation).toHaveBeenCalledTimes(1);
  });

  it("실패는 기억하지 않아 다음에 다시 부른다", async () => {
    const fetchStation = vi
      .fn()
      .mockRejectedValueOnce(new ApiError("server", 503, "service_unavailable"))
      .mockResolvedValueOnce({ station: CITY_HALL });
    await expect(loadNearestStation(point, { fetchStation })).resolves.toEqual({ status: "failed" });
    expect(peekNearestStation(point)).toBeUndefined();
    await expect(loadNearestStation(point, { fetchStation })).resolves.toMatchObject({ status: "found" });
    expect(fetchStation).toHaveBeenCalledTimes(2);
  });
});

describe("A42 예시 응답", () => {
  it("기본 지도 중심(세종대로) 근처는 역을 준다", () => {
    const { station } = sampleNearestStation(37.5717, 126.9768);
    expect(station).not.toBeNull();
    expect(station!.walk_minutes).toBe(Math.max(1, Math.ceil(station!.distance_m / 67)));
    expect(station!.distance_m).toBeLessThanOrEqual(1000);
  });

  it("예시 상권마다 1km 안에 예시역이 있어 예시 모드에서도 줄이 보인다", () => {
    for (const place of [...SAMPLE_PLACES.filter((p) => p.region !== null), ...NEIGHBORHOODS]) {
      const { station } = sampleNearestStation(place.lat, place.lng);
      expect(station, `${place.lat},${place.lng}`).not.toBeNull();
    }
  });

  it("서버처럼 같은 이름 500m 안 노선을 묶는다(공덕 환승역)", () => {
    const { station } = sampleNearestStation(37.544, 126.9515);
    expect(station?.name).toBe("공덕");
    expect(station?.lines).toEqual(["5호선", "6호선", "경의중앙선", "공항철도1호선"]);
  });

  it("1,000m 밖이면 null 이다", () => {
    expect(sampleNearestStation(37.65, 127.05)).toEqual({ station: null });
  });
});
