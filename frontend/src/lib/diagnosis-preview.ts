import type { components } from "@/lib/api/schema";
import { calcLoss, calcProfit } from "@/lib/mock/startup/calc";
import { CATEGORIES, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import type { Category, CostParams, FormState, Neighborhood, RadiusM, Report } from "@/lib/mock/startup/types";
import { toSurvivalView } from "@/lib/survival-view";

/**
 * 결과 미리보기(`/diagnose/preview`)에만 쓰는 예시 결과 (SCRUM-253).
 * 진단하면 어떤 결과 화면을 받는지 보여 주는 테스트 데이터다. 실제 진단 흐름에서는 쓰지 않는다.
 * 생존 값은 A09 응답과 같은 모양으로 적고 화면 변환(toSurvivalView)을 그대로 거친다.
 */

type SurvivalResponse = components["schemas"]["SurvivalResponse"];
type FactorResponse = components["schemas"]["FactorResponse"];

export type DiagnosisPreview = {
  neighborhood: Neighborhood;
  category: Category;
  radiusM: RadiusM;
  form: FormState;
  report: Report;
};

const PREVIEW_FORM: FormState = {
  areaM2: "50",
  depositMan: "3000",
  rentMan: "200",
  maintenanceMan: "20",
  rentVatSeparate: false,
  laborMan: "300",
  otherFixedMan: "100",
  variableCostRate: "40",
  expectedSalesMan: "1500",
  keyMoneyMan: "2000",
  facilityCostMan: "4000",
  annualEscalationPct: "5",
  exitMonth: "12",
  remainingObligationMonths: "12",
  penaltyMan: "0",
  restorationMan: "500",
  penaltyOverlapsRent: false,
};

const PREVIEW_SURVIVAL: SurvivalResponse = {
  available: true,
  model_version: null,
  interval_level: 0.9,
  sample_size: null,
  reason: null,
  points: [
    {
      month: 12,
      method: "lightgbm",
      scope: "location_category",
      probability: 0.78,
      lower: 0.71,
      upper: 0.84,
      baseline: 0.74,
    },
    {
      month: 24,
      method: "km_baseline",
      scope: "seoul_category",
      probability: 0.62,
      lower: null,
      upper: null,
      baseline: 0.62,
    },
    {
      month: 36,
      method: "km_baseline",
      scope: "seoul_category",
      probability: 0.51,
      lower: null,
      upper: null,
      baseline: 0.51,
    },
  ],
};

const PREVIEW_FACTORS: FactorResponse[] = [
  { name: "주변 같은 업종 매장이 많아요", direction: "risk", contribution: -0.04 },
  { name: "유동인구가 많은 시간대가 업종과 맞아요", direction: "positive", contribution: 0.05 },
];

const toKrw = (man: string) => Math.round(Number(man) * 1e4);

function previewCostParams(form: FormState): CostParams {
  return {
    rentKrw: toKrw(form.rentMan),
    maintenanceKrw: toKrw(form.maintenanceMan),
    rentVatSeparate: form.rentVatSeparate,
    laborKrw: toKrw(form.laborMan),
    otherFixedKrw: toKrw(form.otherFixedMan),
    variableCostRatePct: Number(form.variableCostRate),
    expectedSalesKrw: toKrw(form.expectedSalesMan),
    keyMoneyKrw: toKrw(form.keyMoneyMan),
    facilityCostKrw: toKrw(form.facilityCostMan),
    annualEscalationPct: Number(form.annualEscalationPct),
    exitMonth: Number(form.exitMonth),
    remainingObligationMonths: Number(form.remainingObligationMonths),
    penaltyKrw: toKrw(form.penaltyMan),
    restorationKrw: toKrw(form.restorationMan),
    penaltyOverlapsRent: form.penaltyOverlapsRent,
  };
}

/**
 * 미리보기 결과. 결과 화면에서 월세 슬라이더나 중도 종료 조건을 바꾸면
 * 그 값으로 같은 계산식을 다시 거친다. 생존 값은 바뀌지 않는다.
 */
export function buildDiagnosisPreview(
  form: FormState = PREVIEW_FORM,
  rentMan: number = Number(form.rentMan),
): DiagnosisPreview {
  const neighborhood = NEIGHBORHOODS[0];
  const category = CATEGORIES[0];
  if (!neighborhood || !category) throw new Error("미리보기 예시 동네·업종이 없어요");
  const params = previewCostParams({ ...form, rentMan: String(rentMan) });
  return {
    neighborhood,
    category,
    radiusM: 500,
    form,
    report: {
      survival: toSurvivalView(PREVIEW_SURVIVAL, PREVIEW_FACTORS),
      dataAsOf: null,
      profit: calcProfit(params),
      loss: calcLoss(params),
    },
  };
}
