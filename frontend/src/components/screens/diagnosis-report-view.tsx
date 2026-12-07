"use client";

import { AnimatedMan, AnimatedPercent } from "@/components/animated-number";
import type { ReactNode } from "react";

import { ArrowRight, ChevronDown, ClipboardCheck, FileText, Info, ListChecks, RefreshCw } from "lucide-react";

import { Mascot } from "@/components/mascot";
import { springTransition, useEntered } from "@/components/motion";
import { useAppInfo } from "@/hooks/use-app-info";
import { INC, NumberField } from "@/components/screens/number-field";
import { RentSliderInput } from "@/components/screens/rent-slider-input";
import { SurvivalChart } from "@/components/screens/survival-chart";
import { MascotSpinner } from "@/components/mascot";
import { formatMan, formatManAmount } from "@/lib/mock/startup/calc";
import type { Category, FormState, Neighborhood, Report } from "@/lib/mock/startup/types";
import {
  baselineDiff,
  headlineRow,
  survivalDropNote,
  survivalSummary,
  type FactorView,
  type SurvivalRow,
  type SurvivalView,
} from "@/lib/survival-view";
import { cn } from "@/lib/utils";
import { breakEvenRentButtonMan, rentSliderMax, sliderAffordableMan } from "@/lib/rent-slider";
import { salesKrwFrom, salesSplit, type SalesSplit, type SalesSplitKey } from "@/lib/sales-split";

type DiagnosisReportViewProps = {
  /** 진단 때 위치·업종. 반경은 진단에 쓰지 않아 제목에 넣지 않는다 (SCRUM-242) */
  neighborhood: Neighborhood;
  category: Category;
  /** 지금 지도에서 고른 위치·업종이 진단 때와 다르면 그 값과 다시 진단하기. 제목 아래에 안내를 띄운다 */
  changedSelection?: { neighborhood: Neighborhood; category: Category; onRediagnose: () => void } | null;
  report: Report;
  /** 면적을 넣었는지. 한 줄 결론의 안내 문구에만 쓴다. 산출 방법은 서버 값을 따른다 */
  areaProvided: boolean;
  formState: FormState;
  onChangeForm: (update: (previous: FormState) => FormState) => void;
  sliderRentMan: number;
  initialRentMan: number;
  onSliderRentChange: (rentMan: number) => void;
  /** 슬라이더를 놓았거나 버튼으로 월세를 정했을 때. 서버 계산(A13)을 한 번 부른다 */
  onSliderRentCommit?: (rentMan: number) => void;
  isSliderSyncing: boolean;
  /** 결과 미리보기(예시 결과)면 계약서·체크리스트로 가는 안내를 숨긴다 (SCRUM-253) */
  preview?: boolean;
  /** 진단에 쓴 입력값을 읽기 전용으로 본다. 진단한 뒤에는 입력값을 바꿀 수 없다 (SCRUM-247) */
  onViewInputs: () => void;
  /** 진단 결과(저장된 입력값)가 있을 때만 입력값 보기를 보여 준다 */
  canViewInputs: boolean;
  onGoContract: () => void;
  /** 체크리스트로 간다. 계약서 검토 결과의 체크리스트 버튼과 같은 모양이다 (SCRUM-246) */
  onGoGuide: () => void;
};

/** 결과 화면에서 바꿔 보는 값(월세 슬라이더·중도 종료 조건)은 가정 계산이다. 저장된 입력값은 바뀌지 않는다 (SCRUM-247) */
const ASSUMPTION_NOTE = "가정해서 계산해 보는 값이에요. 저장된 입력값은 바뀌지 않아요.";

/** S05 진단 결과. 요약 아래를 생존·손익 탭으로 나눈다. */
export function DiagnosisReportView({
  neighborhood,
  category,
  changedSelection = null,
  report,
  areaProvided,
  formState,
  onChangeForm,
  sliderRentMan,
  initialRentMan,
  onSliderRentChange,
  onSliderRentCommit,
  isSliderSyncing,
  preview = false,
  onViewInputs,
  canViewInputs,
  onGoContract,
  onGoGuide,
}: DiagnosisReportViewProps) {
  const { profit } = report;
  const headline = headlineRow(report.survival);
  const conclusion = buildConclusion({ areaProvided, report });
  const inApp = useAppInfo() !== null;

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <section
        data-coach="report-summary"
        className="rounded-3xl border border-border bg-card p-5 shadow-sm motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-500"
      >
        <div className="flex items-start gap-3">
          <Mascot mood="default" className="size-16" />
          <div className="min-w-0 flex-1">
            <p className="text-sm text-ink-500">
              {neighborhood.name} · {category.label}
            </p>
            <h2 className="mt-1 text-base leading-relaxed font-bold text-foreground">{conclusion.summary}</h2>
            <p className="mt-1 text-sm font-semibold text-primary">{conclusion.next}</p>
            {report.dataAsOf && <p className="mt-1 text-xs text-ink-400 tabular-nums">자료 기준일 {report.dataAsOf}</p>}
          </div>
        </div>
        {changedSelection && <ChangedSelectionNotice {...changedSelection} />}
        <dl className="mt-4 grid grid-cols-2 gap-2.5">
          <div className="rounded-2xl bg-secondary p-3.5">
            <dt className="text-sm text-ink-500">{headline?.year ?? 3}년 생존추정</dt>
            {headline ? (
              <>
                <dd className="mt-1 text-2xl font-extrabold text-foreground tabular-nums">
                  <span className="marker">
                    <AnimatedPercent value={headline.prob} />
                  </span>
                </dd>
                <dd className="text-xs text-ink-400 tabular-nums">{baselineCompare(headline)}</dd>
              </>
            ) : (
              <>
                <dd className="mt-1 text-xl font-extrabold text-ink-500">
                  {SURVIVAL_STATUS_LABEL[report.survival.status]}
                </dd>
                <dd className="text-xs text-ink-400">손익은 그대로 볼 수 있어요</dd>
              </>
            )}
          </div>
          <div className="rounded-2xl bg-secondary p-3.5">
            <dt className="text-sm text-ink-500">손익분기 매출</dt>
            <dd className="mt-1 text-2xl font-extrabold text-foreground tabular-nums">
              <span className="marker">
                <AnimatedMan krw={profit.bepSalesKrw} />
              </span>
            </dd>
            <dd className="text-xs text-ink-400 tabular-nums">월세 {formatManAmount(sliderRentMan)} 기준</dd>
          </div>
        </dl>
        {canViewInputs && (
          // 입력 화면으로 되돌아가는 버튼처럼 보이지 않게, 읽기만 하는 보조 링크 모양으로 낮춘다 (SCRUM-381)
          <button
            type="button"
            onClick={onViewInputs}
            className="mx-auto mt-2 flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-ink-500 underline-offset-2 hover:text-primary hover:underline"
          >
            <ListChecks className="size-4" aria-hidden="true" />
            진단에 쓴 입력값 보기
          </button>
        )}
      </section>

      <div className="space-y-3">
        <SectionLabel>생존진단</SectionLabel>
        <div className="space-y-4">
          <SurvivalPanel survival={report.survival} />
        </div>
      </div>

      <div className="space-y-3">
        <SectionLabel>손익진단</SectionLabel>
        <div className="space-y-4">
          <ProfitPanel
            report={report}
            sliderRentMan={sliderRentMan}
            initialRentMan={initialRentMan}
            onSliderRentChange={onSliderRentChange}
            onSliderRentCommit={onSliderRentCommit}
            isSliderSyncing={isSliderSyncing}
            formState={formState}
            onChangeForm={onChangeForm}
          />
        </div>
      </div>

      {!preview && (
        <section className="rounded-3xl border border-brand-200 bg-primary-soft p-5">
          <h3 className="font-extrabold text-foreground">계약서가 있다면 조건까지 반영해 보세요</h3>
          <p className="mt-1 text-sm text-ink-600">
            관리비, 월세 인상률, 위약금이 입력값과 다르면 손익과 예상 손실이 달라져요.
          </p>
          <ContractCtaButtons inApp={inApp} onGoGuide={onGoGuide} onGoContract={onGoContract} />
        </section>
      )}
    </div>
  );
}

/**
 * 계약서 안내의 버튼 줄. 계약서 검토 결과의 `체크리스트 · 지원정책` 버튼 줄과 같은 구성이다.
 * 휴대폰 폭(앱 웹뷰 포함)에서는 한 줄에 들어가지 않아 글자가 꺾이므로 위아래로 쌓는다 (SCRUM-253).
 * 앱에서는 체크리스트가 먼저 눈에 띄어 그쪽을 누르게 되므로, 주요 행동인 계약서 검토를 맨 위에 둔다.
 * 화면 읽기 순서도 같게 하려고 CSS order 가 아니라 요소 순서를 바꾼다. 웹은 그대로다.
 */
export function ContractCtaButtons({
  inApp,
  onGoGuide,
  onGoContract,
}: {
  inApp: boolean;
  onGoGuide: () => void;
  onGoContract: () => void;
}) {
  const guide = (
    <button
      key="guide"
      type="button"
      onClick={onGoGuide}
      className="flex min-h-12 items-center justify-center gap-1.5 rounded-2xl border border-input bg-card px-4 font-bold whitespace-nowrap text-ink-700"
    >
      <ClipboardCheck className="size-4" aria-hidden="true" />
      체크리스트
    </button>
  );
  const contract = (
    <button
      key="contract"
      type="button"
      onClick={onGoContract}
      className="flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-primary px-4 font-extrabold whitespace-nowrap text-primary-foreground transition-colors hover:bg-primary-hover"
    >
      <FileText className="size-4" aria-hidden="true" />
      임대차 계약서 검토하기
      <ArrowRight className="size-4" aria-hidden="true" />
    </button>
  );
  return <div className="mt-4 flex flex-col gap-2 sm:flex-row">{inApp ? [contract, guide] : [guide, contract]}</div>;
}

const SURVIVAL_STATUS_LABEL: Record<SurvivalView["status"], string> = {
  available: "",
  unavailable: "자료 부족",
  loading: "불러오는 중",
  not_run: "진단 전",
};

/** 3년 값 아래 비교 문구. 기준선 값이면 비교하지 않는다 */
function baselineCompare(row: SurvivalRow): string {
  const diff = baselineDiff(row);
  if (diff === null) return "서울 같은 업종 기준";
  return `서울 같은 업종 ${row.baseline}% (${formatDiff(diff)}%p)`;
}

const formatDiff = (diff: number): string => (diff >= 0 ? `+${diff}` : `${diff}`);

/** S05 한 줄 결론과 다음 행동. 계약하라·말라고 단정하지 않는다 (스펙 R3). */
function buildConclusion({ areaProvided, report }: { areaProvided: boolean; report: Report }): {
  summary: string;
  next: string;
} {
  const { profit, survival } = report;
  const monthly = profit.expectedMonthlyProfitKrw;
  const profitText =
    profit.hasExpectedSales && monthly !== null
      ? monthly >= 0
        ? `예상 매출이면 매달 ${formatMan(monthly)}이 남아요.`
        : `예상 매출로는 매달 ${formatMan(-monthly)} 적자예요.`
      : `손익분기 매출은 월 ${formatMan(profit.bepSalesKrw)}이에요.`;
  const next =
    survival.status === "not_run"
      ? "진단 입력에서 진단하기를 누르면 생존확률도 볼 수 있어요."
      : survival.status === "available" && !areaProvided
        ? "면적을 넣으면 위치 조건을 반영한 3년 생존확률을 볼 수 있어요."
        : !profit.hasExpectedSales
          ? "예상 월매출을 넣으면 월손익과 손익분기 월세도 볼 수 있어요."
          : "계약서 조건까지 넣어 손익을 다시 확인해 보세요.";
  return { summary: `${survivalSummary(survival, areaProvided)} ${profitText}`, next };
}

function SurvivalPanel({ survival }: { survival: SurvivalView }) {
  if (survival.status !== "available") {
    return (
      <section className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-sm" aria-live="polite">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-extrabold text-foreground">3년 생존확률</h3>
          {survival.status === "loading" ? (
            <span role="img" aria-label="불러오는 중">
              <MascotSpinner motion="lights" className="size-5" />
            </span>
          ) : (
            <span className="inline-flex items-center justify-center rounded-full bg-muted px-2 py-0.5 text-xs font-bold text-ink-600">
              {SURVIVAL_STATUS_LABEL[survival.status]}
            </span>
          )}
        </div>
        <p className="text-sm text-ink-600">
          {survival.status === "unavailable"
            ? survival.reason
            : survival.status === "loading"
              ? "생존 결과를 불러오고 있어요."
              : "진단 입력에서 진단하기를 누르면 생존확률을 계산해요."}
        </p>
        <p className="text-xs text-ink-400">아래 손익 계산은 그대로 볼 수 있어요.</p>
      </section>
    );
  }

  const { rows, intervalLevelPct, sampleSize, riskFactors, positiveFactors } = survival;
  const hasRange = rows.some((r) => r.low !== null && r.high !== null);
  const hasBaselineMark = rows.some((r) => !r.usesBaseline && r.baseline !== null);
  const headline = headlineRow(survival);
  const headlineDiff = headline ? baselineDiff(headline) : null;
  const dropNote = survivalDropNote(survival);
  const rangeNote = [
    intervalLevelPct !== null ? `범위는 ${intervalLevelPct}% 구간이에요.` : null,
    sampleSize !== null ? `근거 표본 ${sampleSize.toLocaleString("ko-KR")}건.` : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <section
        data-coach="report-survival"
        className="space-y-4 rounded-3xl border border-border bg-card p-5 shadow-sm"
      >
        {headline && (
          // 1년은 대개 높아 차이가 잘 드러나지 않으므로 3년을 먼저 크게 보여 준다
          <div className="rounded-2xl bg-primary-soft p-4">
            <div className="flex items-end justify-between gap-3 tabular-nums">
              <div>
                <h3 className="text-sm font-extrabold text-primary">{headline.year}년 생존확률</h3>
                <p className="mt-0.5 text-4xl font-extrabold text-primary">
                  <AnimatedPercent value={headline.prob} />
                </p>
              </div>
              <p className="text-right text-xs text-ink-500">
                {headlineDiff === null ? (
                  "서울 같은 업종 기준"
                ) : (
                  <>
                    서울 같은 업종 {headline.baseline}%
                    <span className="mt-0.5 block text-sm font-bold text-ink-700">
                      {formatDiff(headlineDiff)}%p {headlineDiff >= 0 ? "높아요" : "낮아요"}
                    </span>
                  </>
                )}
              </p>
            </div>
            {dropNote && <p className="mt-2 text-sm text-ink-600">{dropNote}</p>}
          </div>
        )}
        <h4 className="text-sm font-bold text-ink-700">연도별 변화</h4>
        <SurvivalChart rows={rows} highlightYear={headline?.year ?? null} />
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-500" aria-label="막대 읽는 법">
          <li className="flex items-center gap-1.5">
            <span className="h-2 w-4 rounded-full bg-primary" aria-hidden="true" />
            생존확률
          </li>
          {hasRange && (
            <li className="flex items-center gap-1.5">
              <span className="h-2 w-4 rounded-full bg-brand-100" aria-hidden="true" />
              범위
            </li>
          )}
          {hasBaselineMark && (
            <li className="flex items-center gap-1.5">
              <span className="h-3 w-0.5 rounded-full bg-foreground" aria-hidden="true" />
              서울 같은 업종
            </li>
          )}
        </ul>
        <p className="flex items-start gap-2 rounded-2xl bg-secondary p-3 text-sm text-ink-600">
          <Info className="mt-0.5 size-4 shrink-0 text-ink-400" aria-hidden="true" />
          <span>
            같은 업종 통계로 낸 추정이고, 특정 가게의 확정 예측이 아니에요. 월세는 생존확률에 쓰지 않아요.
            {rangeNote && <span className="mt-0.5 block text-xs text-ink-400">{rangeNote}</span>}
            {headline?.usesBaseline && (
              <span className="mt-0.5 block text-xs text-ink-400">
                지금은 {headline.year}년이 서울 업종 단위 결과라 다른 자리와 생존확률로 비교하기 어려워요.
              </span>
            )}
          </span>
        </p>
      </section>

      <section className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-sm">
        <div className="flex items-baseline justify-between">
          <h3 className="font-extrabold text-foreground">눈여겨볼 요인</h3>
          <span className="text-xs text-ink-400">눌러서 이유 보기 · 원인은 아니에요</span>
        </div>
        {riskFactors.length + positiveFactors.length === 0 ? (
          <p className="text-sm text-ink-600">업종 기준선 결과라 이 자리의 요인은 보여 드리지 않아요.</p>
        ) : (
          <ul className="space-y-2">
            {riskFactors.map((factor, index) => (
              <FactorItem key={`r-${index}`} kind="risk" factor={factor} />
            ))}
            {positiveFactors.map((factor, index) => (
              <FactorItem key={`p-${index}`} kind="positive" factor={factor} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function FactorItem({ kind, factor }: { kind: "risk" | "positive"; factor: FactorView }) {
  const risk = kind === "risk";
  return (
    <li>
      <details
        className={cn(
          "group rounded-2xl border",
          risk ? "border-destructive-line bg-destructive-soft" : "border-success-line bg-success-soft",
        )}
      >
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 p-3 [&::-webkit-details-marker]:hidden">
          <span
            className={cn(
              "inline-flex items-center justify-center shrink-0 rounded-full px-2 py-0.5 text-xs font-bold text-white",
              risk ? "bg-destructive" : "bg-success-500",
            )}
          >
            {risk ? "위험" : "긍정"}
          </span>
          <span className={cn("flex-1 text-sm font-semibold", risk ? "text-destructive-700" : "text-success-700")}>
            {factor.name}
          </span>
          <ChevronDown
            className="size-4 shrink-0 text-ink-400 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <p className="px-3 pb-3 text-sm text-ink-600">{factor.explanation}</p>
      </details>
    </li>
  );
}

function ProfitPanel({
  report,
  sliderRentMan,
  initialRentMan,
  onSliderRentChange,
  onSliderRentCommit,
  isSliderSyncing,
  formState,
  onChangeForm,
}: {
  report: Report;
  sliderRentMan: number;
  initialRentMan: number;
  onSliderRentChange: (rentMan: number) => void;
  /** 슬라이더를 놓았거나 버튼으로 월세를 정했을 때. 서버 계산(A13)을 한 번 부른다 */
  onSliderRentCommit?: (rentMan: number) => void;
  isSliderSyncing: boolean;
  formState: FormState;
  onChangeForm: (update: (previous: FormState) => FormState) => void;
}) {
  const { profit } = report;
  // 슬라이더는 입력한 기준(부가세 포함·별도)의 월세라 한도도 같은 기준으로 바꾼다. 위 카드는 늘 부가세 제외다
  const affordableMan = sliderAffordableMan(profit.affordableRentKrw, formState.rentVatSeparate);
  // 손익분기 월세도 최대값에 넣어 손익분기 표시가 늘 슬라이더 안에 보이게 한다
  const sliderMax = rentSliderMax(initialRentMan, affordableMan);
  // 버튼은 10만원 단위로 내려 맞춘다. 반올림하면 손익분기를 넘어 적자가 난다
  const breakEvenButtonMan = breakEvenRentButtonMan(profit.affordableRentKrw, formState.rentVatSeparate);
  const affordableVatNote = formState.rentVatSeparate ? "" : " · 부가세 포함";
  const hasAffordable = affordableMan !== null && affordableMan >= 0;
  const affordableInRange = hasAffordable && affordableMan <= sliderMax;
  const monthly = profit.expectedMonthlyProfitKrw;
  // 버튼으로 월세를 정하면 놓은 것과 같이 서버 계산을 한 번 부른다
  const setRent = (rentMan: number) => {
    onSliderRentChange(rentMan);
    onSliderRentCommit?.(rentMan);
  };

  return (
    <>
      <section data-coach="report-profit" className="space-y-4 rounded-3xl border border-border bg-card p-5 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-extrabold text-foreground">월세에 따른 손익</h3>
          {isSliderSyncing && (
            <span role="img" aria-label="다시 계산 중">
              <MascotSpinner className="size-5" />
            </span>
          )}
        </div>
        <p className="-mt-2 text-xs text-ink-500">{ASSUMPTION_NOTE}</p>
        <dl className="grid grid-cols-2 gap-2.5">
          <ProfitStat label="월 고정비 합계" value={<AnimatedMan krw={profit.monthlyFixedCostKrw} />} />
          <ProfitStat label="손익분기 매출" value={<AnimatedMan krw={profit.bepSalesKrw} />} tone="brand" />
          <ProfitStat
            label="예상 월손익"
            value={profit.hasExpectedSales ? <AnimatedMan krw={monthly} signed /> : "매출 미입력"}
            tone={monthly === null ? "muted" : monthly >= 0 ? "good" : "bad"}
          />
          <ProfitStat
            label="손익분기 월세"
            value={profit.hasExpectedSales ? <AnimatedMan krw={profit.affordableRentKrw} /> : "매출 미입력"}
            // 월손익이 적자면 옆 카드와 같은 빨강으로 둔다. 지금 월세가 손익분기 월세를 넘었다는 뜻이다
            tone={
              !profit.hasExpectedSales
                ? "muted"
                : profit.isDeficitWithoutRent || (monthly !== null && monthly < 0)
                  ? "bad"
                  : "good"
            }
            note={
              !profit.hasExpectedSales
                ? undefined
                : profit.isDeficitWithoutRent
                  ? "월세가 없어도 적자예요"
                  : "부가세 제외"
            }
          />
        </dl>

        <SalesSplitBar split={salesSplit(profit, salesKrwFrom(formState.expectedSalesMan))} />

        <div className="space-y-3 rounded-2xl bg-secondary p-4">
          <RentSliderInput
            value={sliderRentMan}
            max={sliderMax}
            affordableMan={affordableInRange ? affordableMan : null}
            affordableNote={affordableVatNote}
            onSettle={onSliderRentChange}
            onCommit={onSliderRentCommit}
          />
          <div className="flex flex-wrap justify-center gap-2 sm:justify-start">
            <button
              type="button"
              disabled={!hasAffordable}
              onClick={() => breakEvenButtonMan !== null && setRent(Math.min(sliderMax, breakEvenButtonMan))}
              className="min-h-11 rounded-xl bg-success-500 px-3 text-sm font-bold text-white disabled:bg-line disabled:text-ink-400"
            >
              손익분기 월세로 맞추기
            </button>
            {sliderRentMan !== initialRentMan && (
              <button
                type="button"
                onClick={() => setRent(initialRentMan)}
                className="min-h-11 rounded-xl border border-line-strong bg-card px-3 text-sm font-bold text-ink-600"
              >
                입력한 월세로 되돌리기
              </button>
            )}
          </div>
          <p className="text-xs text-ink-400">월세를 바꿔도 생존확률은 그대로예요. 바뀌는 건 손익뿐이에요.</p>
          {profit.hasExpectedSales && (
            <p className="text-xs text-ink-400">
              손익분기 월세는 월손익이 0원이 되는 월세로, 입력한 매출·비용으로 계산한 값(부가세 제외)이에요. 주변 월세
              시세가 아니에요.
            </p>
          )}
        </div>
      </section>

      <LossSection report={report} formState={formState} onChangeForm={onChangeForm} />
    </>
  );
}

/** 중도 종료 시 예상 손실(기획서 7번). 종료 시점과 남은 의무 개월 등은 결과 화면에서 사용자가 조정한다. */
function LossSection({
  report,
  formState,
  onChangeForm,
}: {
  report: Report;
  formState: FormState;
  onChangeForm: (update: (previous: FormState) => FormState) => void;
}) {
  const { loss } = report;
  const update = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    onChangeForm((previous) => ({ ...previous, [key]: value }));

  if (!loss.hasSales) {
    return (
      <section className="space-y-2 rounded-3xl border border-border bg-card p-5 shadow-sm">
        <h3 className="font-extrabold text-foreground">중도에 그만두면 예상 손실</h3>
        <p className="text-sm text-ink-600">
          예상 월매출을 넣으면 계산돼요. 매출이 없으면 영업손실을 알 수 없어 손실을 추정하지 않아요.
        </p>
      </section>
    );
  }

  return (
    // 좁은 폰은 카드와 접기 영역의 여백이 겹쳐 입력 칸이 좁아지므로 안쪽 여백을 줄인다. 넓은 화면은 그대로
    <section className="space-y-3 rounded-3xl border border-border bg-card p-4 shadow-sm sm:p-5">
      <div className="space-y-0.5">
        <h3 className="font-extrabold text-foreground">중도에 그만두면 예상 손실</h3>
        <p className="text-xs text-ink-500">{ASSUMPTION_NOTE}</p>
      </div>
      {/* 휴대폰 폭은 문구 아래에 금액을 가운데로 크게 둔다. 넓은 화면은 한 줄 양 끝 */}
      <div className="flex flex-col items-center gap-1 rounded-2xl border border-destructive-line bg-destructive-soft p-4 text-center sm:flex-row sm:items-baseline sm:justify-between sm:text-left">
        <span className="text-sm whitespace-nowrap text-destructive-700">
          {Math.max(1, Number(formState.exitMonth) || 12)}개월 차에 그만두면
        </span>
        <span className="text-2xl font-extrabold whitespace-nowrap text-destructive tabular-nums">
          {formatMan(loss.totalConservativeLossKrw)}
        </span>
      </div>
      {/* 휴대폰 폭은 1열 목록(이름 왼쪽, 금액 오른쪽)이라 칸이 좁아 금액이 줄바꿈되지 않는다. 넓은 화면은 2열 */}
      <dl className="grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-2 sm:gap-2">
        <LossRow label="권리금+시설비" value={formatMan(loss.sunkInitialKrw)} />
        <LossRow label="누적 영업손실" value={formatMan(loss.cumulativeOperatingLossKrw)} />
        <LossRow label="남은 월세·관리비" value={formatMan(loss.postExitRentBurdenKrw)} />
        <LossRow label="위약금·원상복구" value={formatMan(loss.penaltyKrw + loss.restorationKrw)} />
      </dl>
      <p className="text-xs text-ink-400">
        권리금·시설비는 회수하지 못하고, 보증금은 모두 돌려받는다고 가정했어요. 보증금을 못 돌려받으면 손실이 더 커져요.
        비워 둔 조건은 0으로 계산해요.
      </p>

      <details className="group rounded-2xl border border-border bg-secondary">
        <summary className="flex min-h-11 cursor-pointer items-center justify-between px-3 text-sm font-bold text-ink-700 sm:px-4">
          그만두는 조건 바꿔 보기
          <ChevronDown className="size-4 text-ink-400 transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        {/* grid-cols-1(minmax(0,1fr)): 칸의 최소 폭 때문에 열이 카드보다 넓어지지 않게 한다 */}
        <div className="grid grid-cols-1 gap-4 px-3 pb-4 sm:px-4">
          <NumberField
            label="그만두는 시점"
            unit="개월 차"
            increments={INC.months}
            value={formState.exitMonth}
            onChange={(value) => update("exitMonth", value)}
          />
          <NumberField
            label="남은 의무 기간"
            unit="개월"
            increments={INC.months}
            value={formState.remainingObligationMonths}
            onChange={(value) => update("remainingObligationMonths", value)}
          />
          <NumberField
            label="연 월세 인상률"
            unit="%"
            increments={INC.pct}
            value={formState.annualEscalationPct}
            onChange={(value) => update("annualEscalationPct", value)}
          />
          <NumberField
            label="위약금"
            unit="만원"
            increments={INC.largeMan}
            value={formState.penaltyMan}
            onChange={(value) => update("penaltyMan", value)}
          />
          <NumberField
            label="원상복구비"
            unit="만원"
            increments={INC.largeMan}
            value={formState.restorationMan}
            onChange={(value) => update("restorationMan", value)}
          />
          <label className="inline-flex min-h-11 justify-self-end cursor-pointer items-center gap-2 select-none">
            <input
              type="checkbox"
              checked={formState.penaltyOverlapsRent}
              onChange={(e) => update("penaltyOverlapsRent", e.target.checked)}
              className="size-5 accent-brand"
            />
            <span className="text-sm text-ink-600">위약금에 남은 월세가 포함돼 있어요</span>
          </label>
        </div>
      </details>
    </section>
  );
}

function ProfitStat({
  label,
  value,
  tone = "default",
  note,
}: {
  label: string;
  value: ReactNode;
  tone?: "default" | "brand" | "good" | "bad" | "muted";
  note?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border p-3.5",
        tone === "good" && "border-success-line bg-success-soft",
        tone === "bad" && "border-destructive-line bg-destructive-soft",
        tone === "muted" && "border-input bg-muted",
        (tone === "default" || tone === "brand") && "border-border bg-secondary",
      )}
    >
      <dt className="text-sm text-ink-600">{label}</dt>
      <dd
        className={cn(
          "mt-1 text-lg font-extrabold tabular-nums",
          tone === "good" && "text-success-700",
          tone === "bad" && "text-destructive",
          tone === "muted" && "text-muted-foreground",
          tone === "brand" && "text-brand",
          tone === "default" && "text-foreground",
        )}
      >
        {/* 굴러가는 숫자(NumberFlow)는 섀도 DOM 레이어라 부모 글자색이 바뀌어도 다시 칠하지 않을 때가 있다.
            적자↔흑자로 색이 바뀌면 새로 그려 카드 색과 맞춘다 */}
        <span key={tone}>{value}</span>
      </dd>
      {note && (
        <dd className={cn("text-xs font-bold", tone === "bad" ? "text-destructive" : "text-ink-500")}>{note}</dd>
      )}
    </div>
  );
}

const SPLIT_COLOR: Record<SalesSplitKey, string> = {
  rent: "bg-primary",
  variable: "bg-ink-200",
  otherFixed: "bg-brand-300",
  profit: "bg-success-500",
};

/**
 * 예상 월매출이 월세·재료비·인건비 등·남는 돈으로 어떻게 나뉘는지 색 막대로 보여 준다.
 * 처음에는 0에서 차오르고, 월세 슬라이더를 움직이면 칸 너비가 부드럽게 바뀐다. 예상 월매출이 없으면 그리지 않는다.
 */
export function SalesSplitBar({ split }: { split: SalesSplit | null }) {
  const entered = useEntered();
  if (!split) return null;
  // 남는 돈은 막대에만 칸으로 두고, 목록 대신 아래 안내 글로 알린다 (모자랄 때와 같은 방식)
  const leftoverKrw = split.parts.find((part) => part.key === "profit")?.krw ?? 0;
  const costParts = split.parts.filter((part) => part.key !== "profit");
  return (
    <div className="space-y-3 rounded-2xl border border-border p-4">
      <p className="text-sm font-bold text-ink-700">예상 월매출 {formatMan(split.salesKrw)}은 이렇게 나뉘어요</p>
      <div
        role="img"
        aria-label={split.parts.map((part) => `${part.label} ${formatMan(part.krw)}`).join(", ")}
        className="flex h-6 gap-0.5 overflow-hidden rounded-xl bg-muted"
      >
        {split.parts.map((part, index) => (
          <div
            key={part.key}
            data-motion=""
            className={SPLIT_COLOR[part.key]}
            style={{ width: entered ? `${part.pct}%` : "0%", ...springTransition("width", 700, index * 80) }}
          />
        ))}
      </div>
      <dl className="divide-y divide-border text-sm">
        {costParts.map((part) => (
          <div key={part.key} className="flex items-center justify-between gap-3 py-2.5">
            <dt className="flex items-center gap-2 whitespace-nowrap text-ink-600">
              <span className={cn("size-2.5 rounded-sm", SPLIT_COLOR[part.key])} aria-hidden="true" />
              {part.label}
            </dt>
            <dd className="text-right font-extrabold whitespace-nowrap text-foreground tabular-nums">
              {formatMan(part.krw)}
            </dd>
          </div>
        ))}
      </dl>
      {leftoverKrw > 0 && (
        <p className="flex items-center gap-2 rounded-xl border border-success-line bg-success-soft px-3 py-2.5 text-sm font-bold text-success-700">
          <span className={cn("size-2.5 shrink-0 rounded-sm", SPLIT_COLOR.profit)} aria-hidden="true" />
          비용을 다 내고 매달 {formatMan(leftoverKrw)}이 남아요
        </p>
      )}
      {split.shortfallKrw > 0 && (
        <p className="rounded-xl border border-destructive-line bg-destructive-soft px-3 py-2.5 text-sm font-bold text-destructive-700">
          비용이 매출보다 {formatMan(split.shortfallKrw)} 많아 매달 모자라요
        </p>
      )}
    </div>
  );
}

function LossRow({ label, value }: { label: string; value: string }) {
  return (
    // 한 줄 양 끝에 이름과 금액을 둔다. 금액은 끊지 않고, 칸이 모자라면 이름 쪽이 줄바꿈한다
    <div className="flex items-baseline justify-between gap-3 rounded-xl bg-secondary px-3 py-2.5">
      <dt className="min-w-0 text-ink-500 break-keep">{label}</dt>
      <dd className="shrink-0 font-bold whitespace-nowrap text-foreground tabular-nums">{value}</dd>
    </div>
  );
}

/** 숫자가 0부터 올라가며 나타난다 */
function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <h2 className="flex items-center gap-2 px-1 text-sm font-extrabold text-ink-500">
      <span className="h-4 w-1 rounded-full bg-primary" aria-hidden="true" />
      {children}
    </h2>
  );
}

/**
 * 진단한 뒤 지도에서 위치·업종을 바꿨을 때의 안내 (SCRUM-242). 결과는 그대로 두고, 지금 고른 조건으로 다시 진단하게 한다.
 * 값을 진단 때로 되돌리면 사라진다
 */
export function ChangedSelectionNotice({
  neighborhood,
  category,
  onRediagnose,
}: {
  neighborhood: Neighborhood;
  category: Category;
  onRediagnose: () => void;
}) {
  return (
    <div
      role="note"
      data-changed-selection=""
      className="mt-4 rounded-2xl border border-brand-200 bg-primary-soft px-4 py-3 text-sm text-foreground"
    >
      <p className="flex items-start gap-2">
        <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <span>
          지도에서 고른 조건(
          <b>
            {neighborhood.name} · {category.label}
          </b>
          )과 다른 진단 결과예요.
        </span>
      </p>
      <button
        type="button"
        onClick={onRediagnose}
        className="mt-2 inline-flex min-h-11 items-center gap-1 rounded-xl px-1 font-bold text-primary hover:text-primary-hover"
      >
        <RefreshCw className="size-4" aria-hidden="true" />이 조건으로 다시 진단
      </button>
    </div>
  );
}
