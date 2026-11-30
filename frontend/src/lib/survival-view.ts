import type { components } from "@/lib/api/schema";

/**
 * 진단 결과의 생존 영역 (스펙 specs/survival-diagnosis R1~R7, SCRUM-125).
 * A09·A11 응답의 `survival`·`factors` 를 화면에 그릴 값으로 바꾼다.
 * 산출 방법·단위는 화면이 추측하지 않고 서버가 값마다 준 method·scope 를 그대로 쓴다.
 */
type SurvivalResponse = components["schemas"]["SurvivalResponse"];
type SurvivalPoint = components["schemas"]["SurvivalPointResponse"];
type FactorResponse = components["schemas"]["FactorResponse"];

/** 화면 한 줄(1·2·3년). 확률은 % 소수 첫째 자리 */
export type SurvivalRow = {
  year: number;
  prob: number;
  /** 범위가 없으면 null */
  low: number | null;
  high: number | null;
  /** 서울 같은 업종 기준선. 없으면 null */
  baseline: number | null;
  /** 산출 방법과 단위. 예: "서울 같은 업종 · Kaplan-Meier 기준선" */
  method: string;
  /** 업종 기준선(Kaplan-Meier) 값인지 */
  usesBaseline: boolean;
};

export type SurvivalView =
  | {
      status: "available";
      rows: SurvivalRow[];
      /** 범위의 신뢰수준(%). 없으면 null */
      intervalLevelPct: number | null;
      sampleSize: number | null;
      modelVersion: string | null;
      riskFactors: string[];
      positiveFactors: string[];
    }
  /** 자료 부족(R7). 확률 대신 사유만 보여 주고 손익은 그대로 둔다 */
  | { status: "unavailable"; reason: string }
  /** 진단하기(A09)를 거치지 않고 결과 화면을 열었을 때 */
  | { status: "not_run" }
  /** 분석기록에서 다시 열어 A11 을 기다리는 중 */
  | { status: "loading" };

/** 방향마다 보여 줄 요인 수 (스펙 R2, ai_core MAX_FACTORS_PER_DIRECTION) */
export const MAX_FACTORS = 3;

const METHOD_LABEL: Record<SurvivalPoint["method"], string> = {
  km_baseline: "Kaplan-Meier 기준선",
  logistic: "로지스틱 모델",
  lightgbm: "LightGBM 모델",
};

const SCOPE_LABEL: Record<SurvivalPoint["scope"], string> = {
  location_category: "이 위치 · 같은 업종",
  dong_category: "같은 동 · 같은 업종",
  seoul_category: "서울 같은 업종",
};

const REASON_TEXT: Record<string, string> = {
  insufficient_data: "이 조건은 근거 자료가 부족해 생존확률을 보여 드리지 않아요.",
  model_not_ready: "생존 추정 모델이 아직 준비되지 않아 생존확률을 보여 드리지 않아요.",
};
const DEFAULT_REASON = "생존확률을 계산할 근거가 부족해 보여 드리지 않아요.";

/** 0~1 확률을 % 소수 첫째 자리로 */
export const toPct = (value: number): number => Math.round(value * 1000) / 10;

export const methodLabel = (point: Pick<SurvivalPoint, "method" | "scope">): string =>
  `${SCOPE_LABEL[point.scope]} · ${METHOD_LABEL[point.method]}`;

export const reasonText = (reason: string | null): string => (reason && REASON_TEXT[reason]) || DEFAULT_REASON;

function toRow(point: SurvivalPoint): SurvivalRow {
  return {
    year: point.month / 12,
    prob: toPct(point.probability),
    low: point.lower === null ? null : toPct(point.lower),
    high: point.upper === null ? null : toPct(point.upper),
    baseline: point.baseline === null ? null : toPct(point.baseline),
    method: methodLabel(point),
    usesBaseline: point.method === "km_baseline",
  };
}

/** 크기 순으로 방향마다 최대 3개. 기여도는 원인이 아니라 크기만 뜻한다 */
function topFactors(factors: readonly FactorResponse[], direction: FactorResponse["direction"]): string[] {
  return factors
    .filter((f) => f.direction === direction)
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution))
    .slice(0, MAX_FACTORS)
    .map((f) => f.name);
}

export function toSurvivalView(survival: SurvivalResponse, factors: readonly FactorResponse[]): SurvivalView {
  if (!survival.available || survival.points.length === 0) {
    return { status: "unavailable", reason: reasonText(survival.reason) };
  }
  return {
    status: "available",
    rows: [...survival.points].sort((a, b) => a.month - b.month).map(toRow),
    intervalLevelPct: survival.interval_level === null ? null : toPct(survival.interval_level),
    sampleSize: survival.sample_size,
    modelVersion: survival.model_version,
    riskFactors: topFactors(factors, "risk"),
    positiveFactors: topFactors(factors, "positive"),
  };
}

/** 1년 값. 없으면 첫 값 */
export function firstYearRow(view: SurvivalView): SurvivalRow | null {
  if (view.status !== "available") return null;
  return view.rows.find((r) => r.year === 1) ?? view.rows[0] ?? null;
}

/**
 * S05 한 줄 결론의 생존 문장. 확정 예측이나 계약 권유·만류로 읽히지 않게 쓴다 (R3).
 * 면적을 넣었는데도 1년이 기준선이면 자리 이력이 없어서다(R6).
 */
export function survivalSummary(view: SurvivalView, areaProvided: boolean): string {
  if (view.status === "loading") return "생존 결과를 불러오고 있어요.";
  if (view.status === "not_run") return "생존확률은 진단하기를 누르면 계산해요.";
  if (view.status === "unavailable") return "생존확률은 자료가 부족해 보여 드리지 않아요.";
  const year1 = firstYearRow(view);
  if (!year1 || year1.usesBaseline || year1.baseline === null) {
    return areaProvided
      ? "이 자리의 이력 자료가 없어 생존확률은 서울 같은 업종 기준으로 보여 드려요."
      : "면적을 넣지 않아 생존확률은 서울 같은 업종 기준으로 보여 드려요.";
  }
  const diff = Math.round((year1.prob - year1.baseline) * 10) / 10;
  if (Math.abs(diff) < 1) return "이 위치 조건의 1년 생존추정은 서울 같은 업종과 비슷해요.";
  return `이 위치 조건의 1년 생존추정은 서울 같은 업종보다 ${diff > 0 ? "높아요" : "낮아요"}.`;
}
