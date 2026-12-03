import { describe, expect, it } from "vitest";

import { locateCandidate } from "@/components/screens/entry-modal";
import { diagnosisRequest, selectionFromDiagnosis, type Selection } from "@/components/screens/startup-provider";
import { lookupRegion, pickedCoords } from "@/lib/map-region";
import { SAMPLE_DIAGNOSIS_DETAIL } from "@/lib/mock/diagnoses";
import { CATEGORIES, INITIAL_FORM, INITIAL_PIN, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import { mapPointToLatLng } from "@/lib/mock/startup/geo";
import { parseSelection } from "@/lib/startup-selection";

const GONGDEOK = NEIGHBORHOODS[0]!;
const korean = CATEGORIES.find((c) => c.id === "korean")!;
const noAddress = async () => null;
const sameDong = async () => ({
  dong_code: GONGDEOK.dongCode,
  dong_name: GONGDEOK.shortName,
  gu_name: GONGDEOK.gu,
  supported: true,
});

const selectionWith = (neighborhood: Selection["neighborhood"]): Selection => ({
  neighborhood,
  category: korean,
  categories: [korean],
  radiusM: 500,
  pinCenter: INITIAL_PIN,
});
const sentCoords = (neighborhood: Selection["neighborhood"]) => {
  const { lat, lng } = diagnosisRequest(selectionWith(neighborhood), INITIAL_FORM);
  return { lat, lng };
};

describe("진단에 고른 위치의 실제 좌표를 보낸다 (SCRUM-298)", () => {
  it("지도에서 고르면 핀 위치를 위경도로 바꿔 담는다", async () => {
    const pin = { x: INITIAL_PIN.x + 60, y: INITIAL_PIN.y - 40 };
    const result = await lookupRegion(GONGDEOK, pin, { resolve: sameDong, reverse: noAddress });
    if (result.kind !== "found") throw new Error(result.kind);
    const expected = mapPointToLatLng(pin, GONGDEOK);
    expect([result.neighborhood.pinLat, result.neighborhood.pinLng]).toEqual([expected.lat, expected.lng]);
  });

  it("검색·현재 위치처럼 정확한 좌표를 받으면 핀에서 다시 계산하지 않고 그대로 담는다", async () => {
    const coords = { lat: 37.5452, lng: 126.9531 };
    const result = await lookupRegion(GONGDEOK, INITIAL_PIN, { coords, resolve: sameDong, reverse: noAddress });
    if (result.kind !== "found") throw new Error(result.kind);
    expect([result.neighborhood.pinLat, result.neighborhood.pinLng]).toEqual([coords.lat, coords.lng]);
    expect(pickedCoords(GONGDEOK, INITIAL_PIN, coords)).toBe(coords);
  });

  it("검색 후보는 카카오가 준 좌표를 함께 넘긴다", () => {
    const located = locateCandidate({
      kind: "address",
      name: "서울 마포구 공덕동 253-42",
      address: "서울 마포구 공덕동 253-42",
      lat: GONGDEOK.lat + 0.001,
      lng: GONGDEOK.lng + 0.001,
    });
    if (located.kind !== "found") throw new Error(located.kind);
    expect(located.location.coords).toEqual({ lat: GONGDEOK.lat + 0.001, lng: GONGDEOK.lng + 0.001 });
  });

  it("같은 동 안의 두 위치는 서로 다른 좌표로 A09 를 요청한다", async () => {
    const pick = async (pin: { x: number; y: number }) => {
      const result = await lookupRegion(GONGDEOK, pin, { resolve: sameDong, reverse: noAddress });
      if (result.kind !== "found") throw new Error(result.kind);
      return sentCoords(result.neighborhood);
    };
    const a = await pick({ x: INITIAL_PIN.x - 50, y: INITIAL_PIN.y });
    const b = await pick({ x: INITIAL_PIN.x + 50, y: INITIAL_PIN.y + 30 });
    expect(a).not.toEqual(b);
    expect(a).not.toEqual({ lat: GONGDEOK.lat, lng: GONGDEOK.lng });
  });

  it("예시 동을 그대로 고르면(고른 좌표 없음) 기준점을 보낸다", () => {
    expect(sentCoords(GONGDEOK)).toEqual({ lat: GONGDEOK.lat, lng: GONGDEOK.lng });
  });

  it("기록에서 다시 열면(A11) 그 진단의 좌표를 되살린다", () => {
    const restored = selectionFromDiagnosis(SAMPLE_DIAGNOSIS_DETAIL);
    if (!restored) throw new Error("복원 실패");
    expect(sentCoords(restored.neighborhood)).toEqual({
      lat: SAMPLE_DIAGNOSIS_DETAIL.lat,
      lng: SAMPLE_DIAGNOSIS_DETAIL.lng,
    });
  });
});

describe("탭 저장 선택값의 좌표 (로그인하러 나갔다 와도 유지)", () => {
  const base = { dongCode: GONGDEOK.dongCode, categoryId: "korean", radiusM: 500, pin: INITIAL_PIN };

  it("저장한 좌표를 되살린다", () => {
    expect(parseSelection(JSON.stringify({ ...base, lat: 37.5452, lng: 126.9531 }))).toMatchObject({
      lat: 37.5452,
      lng: 126.9531,
    });
  });

  it("예전 저장값(좌표 없음)이나 깨진 좌표는 버리고 기준점을 쓴다", () => {
    expect(parseSelection(JSON.stringify(base))?.lat).toBeUndefined();
    expect(parseSelection(JSON.stringify({ ...base, lat: 37.5 }))?.lat).toBeUndefined();
    expect(parseSelection(JSON.stringify({ ...base, lat: 137.5, lng: 126.9 }))?.lat).toBeUndefined();
    expect(parseSelection(JSON.stringify({ ...base, lat: "37.5", lng: 126.9 }))?.lat).toBeUndefined();
  });
});
