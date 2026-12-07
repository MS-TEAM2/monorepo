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
  /** 산출 단위. 예: "서울 같은 업종". 모델 이름은 보여 주지 않는다 (SCRUM-308) */
  scope: string;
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
      riskFactors: FactorView[];
      positiveFactors: FactorView[];
    }
  /** 자료 부족(R7). 확률 대신 사유만 보여 주고 손익은 그대로 둔다 */
  | { status: "unavailable"; reason: string }
  /** 진단하기(A09)를 거치지 않고 결과 화면을 열었을 때 */
  | { status: "not_run" }
  /** 분석기록에서 다시 열어 A11 을 기다리는 중 */
  | { status: "loading" };

/** 화면에 그릴 요인. 눌렀을 때 왜 이 요인이 떴는지 설명을 보여 준다 */
export type FactorView = { name: string; explanation: string };

/**
 * 요인 설명. 서버는 이름·방향·크기만 주므로 이름과 방향별 고정 문구를 쓴다.
 * 인과가 아니라 같은 업종 통계에서 본 경향이라고만 말하고, 받지 않은 수치는 적지 않는다.
 */
const FACTOR_EXPLANATION: Record<string, Record<FactorResponse["direction"], string>> = {
  자치구: {
    risk: "입력한 자치구의 같은 업종 매장이 서울 평균보다 일찍 문을 닫은 경향이 있어, 생존확률을 낮추는 쪽으로 반영됐어요.",
    positive:
      "입력한 자치구의 같은 업종 매장이 서울 평균보다 오래 영업한 경향이 있어, 생존확률을 높이는 쪽으로 반영됐어요.",
  },
  "매장 면적": {
    risk: "입력한 면적대의 같은 업종 매장이 평균보다 일찍 문을 닫은 경향이 있어, 생존확률을 낮추는 쪽으로 반영됐어요.",
    positive: "입력한 면적대의 같은 업종 매장이 평균보다 오래 영업한 경향이 있어, 생존확률을 높이는 쪽으로 반영됐어요.",
  },
  "같은 자리의 개업·폐업 이력": {
    risk: "이 자리 가까이의 개업·폐업 이력이 평균보다 불리한 쪽이라, 생존확률을 낮추는 쪽으로 반영됐어요.",
    positive: "이 자리 가까이의 개업·폐업 이력이 평균보다 유리한 쪽이라, 생존확률을 높이는 쪽으로 반영됐어요.",
  },
};

const FALLBACK_EXPLANATION: Record<FactorResponse["direction"], string> = {
  risk: "같은 업종 통계에서 이 조건은 생존확률을 낮추는 쪽으로 반영됐어요.",
  positive: "같은 업종 통계에서 이 조건은 생존확률을 높이는 쪽으로 반영됐어요.",
};

/** 방향마다 보여 줄 요인 수 (스펙 R2, ai_core MAX_FACTORS_PER_DIRECTION) */
export const MAX_FACTORS = 3;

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

export const scopeLabel = (point: Pick<SurvivalPoint, "scope">): string => SCOPE_LABEL[point.scope];

export const reasonText = (reason: string | null): string => (reason && REASON_TEXT[reason]) || DEFAULT_REASON;

function toRow(point: SurvivalPoint): SurvivalRow {
  return {
    year: point.month / 12,
    prob: toPct(point.probability),
    low: point.lower === null ? null : toPct(point.lower),
    high: point.upper === null ? null : toPct(point.upper),
    baseline: point.baseline === null ? null : toPct(point.baseline),
    scope: scopeLabel(point),
    usesBaseline: point.method === "km_baseline",
  };
}

/** 크기 순으로 방향마다 최대 3개. 기여도는 원인이 아니라 크기만 뜻한다 */
function topFactors(factors: readonly FactorResponse[], direction: FactorResponse["direction"]): FactorView[] {
  return factors
    .filter((f) => f.direction === direction)
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution))
    .slice(0, MAX_FACTORS)
    .map((f) => ({
      name: f.name,
      explanation: FACTOR_EXPLANATION[f.name]?.[direction] ?? FALLBACK_EXPLANATION[direction],
    }));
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

/** 화면에서 앞세우는 연차. 1년 생존은 대개 높아 자리마다 차이가 잘 드러나지 않아 3년을 본다 */
export const HEADLINE_YEAR = 3;

/** 앞세울 값(3년). 3년이 없으면 가장 긴 기간 값 */
export function headlineRow(view: SurvivalView): SurvivalRow | null {
  if (view.status !== "available") return null;
  return (
    view.rows.find((r) => r.year === HEADLINE_YEAR) ??
    view.rows.reduce<SurvivalRow | null>(
      (longest, r) => (longest === null || r.year > longest.year ? r : longest),
      null,
    )
  );
}

/** 기준선과의 차이(%p, 소수 첫째 자리). 기준선 값이거나 기준선이 없으면 null */
export function baselineDiff(row: SurvivalRow): number | null {
  if (row.usesBaseline || row.baseline === null) return null;
  return Math.round((row.prob - row.baseline) * 10) / 10;
}

/**
 * 1년과 앞세운 연차 사이에 얼마나 줄어드는지. 받은 두 값의 차이만 말하고 외부 통계는 쓰지 않는다.
 * 두 값이 없거나 같은 연차면 null.
 */
export function survivalDropNote(view: SurvivalView): string | null {
  const year1 = firstYearRow(view);
  const headline = headlineRow(view);
  if (!year1 || !headline || year1.year !== 1 || headline.year <= 1) return null;
  const drop = Math.round((year1.prob - headline.prob) * 10) / 10;
  if (drop <= 0) return null;
  return `1년엔 ${year1.prob}%가 영업을 이어 가지만 ${headline.year}년이 되면 ${headline.prob}%로 ${drop}%p 줄어요. 오래 버틸 수 있는지는 ${headline.year}년 값으로 보세요.`;
}

/**
 * S05 한 줄 결론의 생존 문장. 확정 예측이나 계약 권유·만류로 읽히지 않게 쓴다 (R3).
 * 3년 값을 기준으로 말한다. 면적을 넣었는데도 기준선이면 자리 이력이 없어서다(R6).
 */
export function survivalSummary(view: SurvivalView, areaProvided: boolean): string {
  if (view.status === "loading") return "생존 결과를 불러오고 있어요.";
  if (view.status === "not_run") return "생존확률은 진단하기를 누르면 계산해요.";
  if (view.status === "unavailable") return "생존확률은 자료가 부족해 보여 드리지 않아요.";
  const headline = headlineRow(view);
  const diff = headline ? baselineDiff(headline) : null;
  if (!headline || diff === null) {
    return areaProvided
      ? "이 자리의 이력 자료가 없어 생존확률은 서울 같은 업종 기준으로 보여 드려요."
      : "면적을 넣지 않아 생존확률은 서울 같은 업종 기준으로 보여 드려요.";
  }
  const label = `이 위치 조건의 ${headline.year}년 생존추정은 서울 같은 업종`;
  if (Math.abs(diff) < 1) return `${label}과 비슷해요.`;
  return `${label}보다 ${diff > 0 ? "높아요" : "낮아요"}.`;
}
