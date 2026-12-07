import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createDiagnosis, type DiagnosisDetail } from "@/lib/api/diagnoses";
import { toDiagnosisCreateRequest } from "@/lib/diagnosis-costs";
import { EXAMPLE_FORM, INITIAL_FORM } from "@/lib/mock/startup/data";
import { saveSession, type SessionStorageLike } from "@/lib/session";
import {
  firstYearRow,
  headlineRow,
  survivalDropNote,
  survivalSummary,
  toSurvivalView,
  type SurvivalView,
} from "@/lib/survival-view";

type Survival = DiagnosisDetail["survival"];

const MODEL: Survival = {
  available: true,
  model_version: "m1",
  points: [
    {
      month: 36,
      method: "km_baseline",
      scope: "seoul_category",
      probability: 0.54,
      lower: 0.45,
      upper: 0.62,
      baseline: 0.54,
    },
    {
      month: 12,
      method: "logistic",
      scope: "location_category",
      probability: 0.86,
      lower: 0.8,
      upper: 0.91,
      baseline: 0.84,
    },
    {
      month: 24,
      method: "km_baseline",
      scope: "seoul_category",
      probability: 0.69,
      lower: null,
      upper: null,
      baseline: 0.69,
    },
  ],
  interval_level: 0.95,
  sample_size: 1200,
  reason: null,
};

/** 1·2·3년 모두 위치 조건 모델 값 */
const LOCATION: Survival = {
  ...MODEL,
  points: [
    {
      month: 12,
      method: "logistic",
      scope: "location_category",
      probability: 0.949,
      lower: 0.94,
      upper: 0.957,
      baseline: 0.868,
    },
    {
      month: 24,
      method: "logistic",
      scope: "location_category",
      probability: 0.846,
      lower: 0.831,
      upper: 0.86,
      baseline: 0.726,
    },
    {
      month: 36,
      method: "logistic",
      scope: "location_category",
      probability: 0.704,
      lower: 0.674,
      upper: 0.734,
      baseline: 0.604,
    },
  ],
};

const BASELINE_ONLY: Survival = {
  ...MODEL,
  points: [
    {
      month: 12,
      method: "km_baseline",
      scope: "seoul_category",
      probability: 0.84,
      lower: 0.79,
      upper: 0.88,
      baseline: 0.84,
    },
  ],
};

const unavailable = (reason: string | null): Survival => ({
  available: false,
  model_version: null,
  points: [],
  interval_level: null,
  sample_size: null,
  reason,
});

describe("생존 결과 변환 (R1·R5·R6)", () => {
  it("1·2·3년 순서로 % 값·범위·기준선과 서버가 준 산출 방법·단위를 붙인다", () => {
    const view = toSurvivalView(MODEL, []);
    expect(view.status).toBe("available");
    if (view.status !== "available") return;
    expect(view.rows).toEqual([
      {
        year: 1,
        prob: 86,
        low: 80,
        high: 91,
        baseline: 84,
        scope: "이 위치 · 같은 업종",
        usesBaseline: false,
      },
      {
        year: 2,
        prob: 69,
        low: null,
        high: null,
        baseline: 69,
        scope: "서울 같은 업종",
        usesBaseline: true,
      },
      {
        year: 3,
        prob: 54,
        low: 45,
        high: 62,
        baseline: 54,
        scope: "서울 같은 업종",
        usesBaseline: true,
      },
    ]);
    expect(view.intervalLevelPct).toBe(95);
    expect(view.sampleSize).toBe(1200);
  });

  it("요인은 크기 순으로 위험·긍정 각 최대 3개만 남긴다 (R2)", () => {
    const factors: DiagnosisDetail["factors"] = [
      ...[0.1, -0.5, 0.3, 0.05].map((contribution, index) => ({
        name: `위험${index}`,
        direction: "risk" as const,
        contribution,
      })),
      { name: "긍정", direction: "positive", contribution: 0.2 },
    ];
    const view = toSurvivalView(MODEL, factors);
    if (view.status !== "available") throw new Error("available 이어야 한다");
    expect(view.riskFactors.map((f) => f.name)).toEqual(["위험1", "위험2", "위험0"]);
    expect(view.positiveFactors.map((f) => f.name)).toEqual(["긍정"]);
  });

  it("요인마다 방향에 맞는 설명을 붙이고, 모르는 이름은 기본 설명을 쓴다", () => {
    const view = toSurvivalView(MODEL, [
      { name: "자치구", direction: "risk", contribution: 0.4 },
      { name: "매장 면적", direction: "positive", contribution: 0.3 },
      { name: "처음 보는 요인", direction: "risk", contribution: 0.1 },
    ]);
    if (view.status !== "available") throw new Error("available 이어야 한다");
    expect(view.riskFactors[0]?.explanation).toContain("낮추는");
    expect(view.riskFactors[1]?.explanation).toContain("낮추는");
    expect(view.positiveFactors[0]?.explanation).toContain("높이는");
  });

  it("available 이 false 거나 값이 없으면 자료 부족과 사유를 보여 준다 (R7)", () => {
    expect(toSurvivalView(unavailable("insufficient_data"), [])).toEqual({
      status: "unavailable",
      reason: "이 조건은 근거 자료가 부족해 생존확률을 보여 드리지 않아요.",
    });
    expect(toSurvivalView(unavailable("model_not_ready"), [])).toMatchObject({ status: "unavailable" });
    expect(toSurvivalView(unavailable(null), [])).toMatchObject({ status: "unavailable" });
    expect(toSurvivalView({ ...MODEL, points: [] }, [])).toMatchObject({ status: "unavailable" });
  });
});

describe("한 줄 결론의 생존 문장 (R3)", () => {
  const views: [SurvivalView, boolean][] = [
    [toSurvivalView(LOCATION, []), true],
    [toSurvivalView({ ...LOCATION, points: [{ ...LOCATION.points[2]!, probability: 0.55 }] }, []), true],
    [toSurvivalView(BASELINE_ONLY, []), false],
    [toSurvivalView(BASELINE_ONLY, []), true],
    [toSurvivalView(unavailable("insufficient_data"), []), true],
    [{ status: "not_run" }, true],
    [{ status: "loading" }, true],
  ];

  it("기준선이면 기준선임을, 모델이면 3년 값을 서울 같은 업종과 비교만 말한다", () => {
    expect(survivalSummary(views[0]![0], true)).toBe("이 위치 조건의 3년 생존추정은 서울 같은 업종보다 높아요.");
    expect(survivalSummary(views[1]![0], true)).toBe("이 위치 조건의 3년 생존추정은 서울 같은 업종보다 낮아요.");
    expect(survivalSummary(views[2]![0], false)).toContain("면적을 넣지 않아");
    expect(survivalSummary(views[3]![0], true)).toContain("자리의 이력 자료가 없어");
    expect(survivalSummary(views[4]![0], true)).toContain("자료가 부족해");
  });

  it("어떤 경우에도 계약을 권하거나 말리는 단정 문구가 없다", () => {
    for (const [view, area] of views) {
      expect(survivalSummary(view, area)).not.toMatch(/계약하세요|하지 마세요|망해요|성공해요|확실/);
    }
  });

  it("3년이 서울 업종 기준선이면 1년이 위치 모델이어도 기준선이라고 말한다", () => {
    expect(survivalSummary(toSurvivalView(MODEL, []), true)).toContain("자리의 이력 자료가 없어");
  });

  it("앞세우는 값은 3년이고, 3년이 없으면 가장 긴 기간 값이다", () => {
    expect(headlineRow(toSurvivalView(MODEL, []))?.year).toBe(3);
    expect(headlineRow(toSurvivalView(BASELINE_ONLY, []))?.year).toBe(1);
    expect(headlineRow({ status: "loading" })).toBeNull();
  });

  it("1년에서 3년 사이에 줄어든 폭을 받은 값으로만 말한다", () => {
    expect(survivalDropNote(toSurvivalView(LOCATION, []))).toBe(
      "1년엔 94.9%가 영업을 이어 가지만 3년이 되면 70.4%로 24.5%p 줄어요. 오래 버틸 수 있는지는 3년 값으로 보세요.",
    );
    expect(survivalDropNote(toSurvivalView(BASELINE_ONLY, []))).toBeNull();
    expect(survivalDropNote({ status: "not_run" })).toBeNull();
  });

  it("1년 값이 없으면 첫 값을, 결과가 없으면 null 을 준다", () => {
    expect(firstYearRow(toSurvivalView(MODEL, []))?.year).toBe(1);
    expect(firstYearRow({ status: "not_run" })).toBeNull();
  });
});

describe("A09 요청과 예시 응답", () => {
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

  const location = { address: "서울 마포구 양화로 160", lat: 37.5565, lng: 126.9236 };

  it("위치·업종·면적과 원 단위 비용을 보낸다. 면적이 비면 null", () => {
    const form = { ...INITIAL_FORM, ...EXAMPLE_FORM, areaM2: "33", rentMan: "250" };
    const request = toDiagnosisCreateRequest({ location, categoryId: "cafe", form });
    expect(request).toMatchObject({ ...location, category_id: "cafe", area_sqm: 33 });
    expect(request.costs.monthly_rent).toBe(2_500_000);
    expect(
      toDiagnosisCreateRequest({ location, categoryId: "cafe", form: { ...form, areaM2: "" } }).area_sqm,
    ).toBeNull();
  });

  it("예시 응답은 면적이 있으면 1년을 위치 조건 모델로, 없으면 서울 업종 기준선으로 준다", async () => {
    const form = { ...INITIAL_FORM, ...EXAMPLE_FORM, areaM2: "33" };
    const withArea = await createDiagnosis(toDiagnosisCreateRequest({ location, categoryId: "cafe", form }));
    expect(withArea.address).toBe(location.address);
    expect(withArea.survival.points[0]).toMatchObject({ month: 12, method: "logistic" });
    expect(withArea.factors.length).toBeGreaterThan(0);

    const noArea = await createDiagnosis(
      toDiagnosisCreateRequest({ location, categoryId: "cafe", form: { ...form, areaM2: "" } }),
    );
    expect(noArea.survival.points[0]).toMatchObject({ month: 12, method: "km_baseline", scope: "seoul_category" });
    expect(noArea.factors).toEqual([]);
  });
});
