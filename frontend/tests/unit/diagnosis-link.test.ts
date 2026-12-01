import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  diagnosisBasis,
  matchingDiagnosisId,
  selectionFromDiagnosis,
  type Selection,
} from "@/components/screens/startup-provider";
import { createDiagnosis, createSimulation, getDiagnosis } from "@/lib/api/diagnoses";
import { toDiagnosisCreateRequest, toDiagnosisFormState } from "@/lib/diagnosis-costs";
import { SAMPLE_DIAGNOSIS_DETAIL, SAMPLE_DIAGNOSIS_ID } from "@/lib/mock/diagnoses";
import { CATEGORIES, INITIAL_FORM, INITIAL_PIN, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import { toRentSimulationRequest } from "@/lib/rent-slider";
import { parseContractQuery, parseReportQuery, contractHref, reportHref } from "@/lib/routes";
import { saveSession, type SessionStorageLike } from "@/lib/session";

const gongdeok = NEIGHBORHOODS[0]!;
const yeonnam = NEIGHBORHOODS[1]!;
const cafe = CATEGORIES.find((c) => c.id === "cafe")!;
const korean = CATEGORIES.find((c) => c.id === "korean")!;

const SELECTION: Selection = {
  neighborhood: gongdeok,
  category: cafe,
  categories: [cafe],
  radiusM: 500,
  pinCenter: INITIAL_PIN,
};
const HELD = { id: "diag_1", basis: diagnosisBasis(SELECTION) };

describe("계약에 넘기는 진단 ID (SCRUM-223)", () => {
  it("위치·업종이 진단할 때와 같으면 보관한 ID 다", () => {
    expect(matchingDiagnosisId(HELD, { ...SELECTION, pinCenter: { ...INITIAL_PIN } })).toBe("diag_1");
  });

  it("반경과 지도 업종 필터만 바꾸면 같은 진단이다", () => {
    expect(matchingDiagnosisId(HELD, { ...SELECTION, radiusM: 1000, categories: [] })).toBe("diag_1");
  });

  it.each<[string, Partial<Selection>]>([
    ["업종", { category: korean }],
    ["동", { neighborhood: yeonnam }],
    ["같은 동의 핀 위치", { pinCenter: { x: INITIAL_PIN.x + 10, y: INITIAL_PIN.y } }],
    ["같은 동의 주소", { neighborhood: { ...gongdeok, pinAddress: "서울 마포구 백범로 1" } }],
  ])("%s 을(를) 바꾸면 넘기지 않는다", (_name, patch) => {
    expect(matchingDiagnosisId(HELD, { ...SELECTION, ...patch })).toBeNull();
  });

  it("바꿨던 값을 되돌리면 다시 넘긴다", () => {
    const changed = { ...SELECTION, category: korean };
    expect(matchingDiagnosisId(HELD, { ...changed, category: cafe })).toBe("diag_1");
  });

  it("보관한 진단이 없으면 넘기지 않는다", () => {
    expect(matchingDiagnosisId(null, SELECTION)).toBeNull();
  });
});

describe("진단 상세(A11)를 지도 선택값으로", () => {
  it("진단의 위치·업종을 담고 반경은 500m 다", () => {
    const selection = selectionFromDiagnosis(SAMPLE_DIAGNOSIS_DETAIL);
    expect(selection).toMatchObject({
      neighborhood: { dongCode: "11440660", shortName: "서교동", pinAddress: SAMPLE_DIAGNOSIS_DETAIL.address },
      category: { id: "cafe" },
      radiusM: 500,
    });
    expect(selection?.categories.map((c) => c.id)).toEqual(["cafe"]);
  });

  it("되살린 선택값은 그 진단과 일치한다", () => {
    const selection = selectionFromDiagnosis(SAMPLE_DIAGNOSIS_DETAIL)!;
    expect(matchingDiagnosisId({ id: "diag_1", basis: diagnosisBasis(selection) }, selection)).toBe("diag_1");
  });

  it("모르는 업종이거나 예시 지도에 없는 위치면 null", () => {
    expect(selectionFromDiagnosis({ ...SAMPLE_DIAGNOSIS_DETAIL, category_id: "unknown" })).toBeNull();
    expect(
      selectionFromDiagnosis({ ...SAMPLE_DIAGNOSIS_DETAIL, lat: 35.1, lng: 129.0, dong_code: "0000000000" }),
    ).toBeNull();
  });
});

describe("A09 로 만든 예시 진단을 A11·A13 이 같이 쓴다", () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    const storage: SessionStorageLike = {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => void data.set(key, value),
      removeItem: (key) => void data.delete(key),
    };
    vi.stubGlobal("window", { localStorage: storage, sessionStorage: storage, dispatchEvent: () => true });
    saveSession({ token: "tok", expires_at: new Date(Date.now() + 60_000).toISOString() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const form = { ...INITIAL_FORM, areaM2: "40", rentMan: "180", expectedSalesMan: "" };
  const create = (categoryId = "korean", rentMan = form.rentMan) =>
    createDiagnosis(
      toDiagnosisCreateRequest({
        location: { address: gongdeok.addr, lat: gongdeok.lat, lng: gongdeok.lng },
        categoryId,
        form: { ...form, rentMan },
      }),
    );

  it("진단마다 새 ID 를 주고 A11 이 보낸 위치·업종·비용을 돌려준다", async () => {
    const first = await create("korean");
    const second = await create("cafe", "300");

    expect(first.id).not.toBe(SAMPLE_DIAGNOSIS_ID);
    expect(second.id).not.toBe(first.id);
    await expect(getDiagnosis(first.id)).resolves.toEqual(first);
    await expect(getDiagnosis(second.id)).resolves.toEqual(second);
    expect(first).toMatchObject({ address: gongdeok.addr, category_id: "korean", dong_name: "공덕동" });
  });

  it("결과 → 계약 → 결과의 주소가 같은 ID 를 가리키고, 불러온 진단의 입력이 진단 때와 같다", async () => {
    const { id } = await create();
    const contract = parseContractQuery(new URL(contractHref(id), "http://x").searchParams);
    const report = parseReportQuery(new URL(reportHref(contract!.diagnosisId), "http://x").searchParams);
    const detail = await getDiagnosis(report!.id);

    expect(toDiagnosisFormState(detail)).toMatchObject({ areaM2: "40", rentMan: "180", expectedSalesMan: "" });
    expect(selectionFromDiagnosis(detail)).toMatchObject({
      neighborhood: { dongCode: gongdeok.dongCode, pinAddress: gongdeok.addr },
      category: { id: "korean" },
      pinCenter: INITIAL_PIN,
    });
  });

  it("A13 은 그 진단의 비용으로 계산한다", async () => {
    const { id } = await create("korean", "180");
    const same = await createSimulation(id, toRentSimulationRequest(180));
    const initial = await getDiagnosis(id);

    expect(same.break_even_sales).toBe(initial.simulation.break_even_sales);
  });

  it("없는 ID 는 A11·A13 모두 404", async () => {
    const missing = "00000000-0000-4000-8000-00000000dead";
    await expect(getDiagnosis(missing)).rejects.toMatchObject({ kind: "not_found", status: 404 });
    await expect(createSimulation(missing, toRentSimulationRequest(180))).rejects.toMatchObject({ status: 404 });
  });
});
