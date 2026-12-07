"use client";

import { ChevronLeft, ChevronRight, Eye, MapPin } from "lucide-react";
import { useLayoutEffect, useRef } from "react";

import { useTabState } from "@/lib/tab-state";

import { BackButton } from "@/components/layout/page-back-button";
import { alertAt } from "@/components/feedback/toast";
import { StreetScene } from "@/components/illustrations";
import { MascotTip } from "@/components/mascot";
import { PageIntro } from "@/components/screens/page-intro";
import { StickyActions } from "@/components/screens/sticky-actions";
import { StepProgress } from "@/components/screens/step-progress";
import { INC, NumberField } from "@/components/screens/number-field";
import { validateCostForm, type CostField } from "@/lib/diagnosis-costs";
import { scrollPageTop } from "@/lib/page-scroll";
import type { Category, FormState, Neighborhood, RadiusM } from "@/lib/mock/startup/types";
import { cn } from "@/lib/utils";

type DiagnosisInputViewProps = {
  neighborhood: Neighborhood;
  category: Category;
  radiusM: RadiusM;
  /** 탐색에서 동·업종을 고르고 왔는지. 아니면 1단계에서 상권·업종을 고르는 창으로 안내한다 */
  hasSelection: boolean;
  formState: FormState;
  onChangeForm: (update: (previous: FormState) => FormState) => void;
  /** 첫 단계에서 뒤로 가기. 상권지도로 돌아간다 */
  onBackToMap: () => void;
  /** `변경`·`상권·업종 고르기`. 지도로 가지 않고 상권·분석 범위·업종을 고르는 창을 연다 */
  onChangePlace: () => void;
  /** 예시 결과 미리보기 화면으로 간다 */
  onPreviewResult: () => void;
  onRunDiagnosis: () => void;
  isRunning: boolean;
};

/** 기획서 S04: 입력은 탐색 정보 → 월 비용 → 초기 비용의 3단계 */
const STEP_LABELS = ["탐색 정보", "월 비용", "초기 비용"] as const;

/** 화면 한 장. 월 비용은 칸이 많아 임대·운영 두 장으로 나눈다. */
const PAGES: readonly { step: number; sub?: string; tip: string }[] = [
  { step: 0, tip: "생존확률은 위치, 업종, 면적으로 계산해요. 월세는 생존확률에 쓰지 않아요." },
  { step: 1, sub: "임대 비용", tip: "월세만 꼭 적어 주세요. 보증금과 관리비는 몰라도 괜찮아요." },
  { step: 1, sub: "운영 비용", tip: "예상 월매출은 몰라도 괜찮아요. 비워 두면 손익분기 매출을 알려 드려요." },
  { step: 2, tip: "선택이에요. 비워 두면 0원으로 계산해요." },
];

const LAST_PAGE = PAGES.length - 1;
const SALES_INC = [
  { label: "+10만원", amount: 10 },
  { label: "+100만원", amount: 100 },
  { label: "+500만원", amount: 500 },
] as const;
const FIRST_PROFIT_PAGE = 1;
/** 화면마다 검사하는 칸. 오류가 있으면 그 화면에서 다음으로 가지 않는다 */
const PAGE_FIELDS: readonly (readonly CostField[])[] = [
  ["areaM2"],
  ["rentMan", "maintenanceMan", "depositMan"],
  ["laborMan", "otherFixedMan", "variableCostRate", "expectedSalesMan"],
  ["keyMoneyMan", "facilityCostMan"],
];
const OPERATING_PAGE = 2;

/** S04 진단 입력. 생존진단·손익진단 탭과 3단계로 나눠 한 화면의 입력 칸을 줄인다. */
export function DiagnosisInputView({
  neighborhood,
  category,
  radiusM,
  hasSelection,
  formState,
  onChangeForm,
  onBackToMap,
  onChangePlace,
  onPreviewResult,
  onRunDiagnosis,
  isRunning,
}: DiagnosisInputViewProps) {
  const [page, setPage] = useTabState("diagnose.page", 0);
  // 단계를 바꾸면 맨 위에서 시작하고 포커스를 단계 제목에 둔다 (SCRUM-331). 빈 칸 알림으로 데려갈 때는 그 칸으로 간다
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shownPage = useRef(page);
  const keepScroll = useRef(false);
  useLayoutEffect(() => {
    if (shownPage.current === page) return;
    shownPage.current = page;
    if (keepScroll.current) {
      keepScroll.current = false;
      return;
    }
    scrollPageTop();
    headingRef.current?.focus({ preventScroll: true });
  }, [page]);
  // 위치·업종은 상권지도에서만 고른다. 고르지 않고 왔으면 1단계에서 지도로 안내한다 (SCRUM-230)
  const needsMap = !hasSelection;

  // 검증 규칙은 lib/diagnosis-costs (기획서 S04). 빈 필수 칸은 칸 아래가 아니라 다음 버튼 아래에 모아 알린다
  const errors = validateCostForm(formState);
  const fieldError = (key: CostField) => (formState[key].trim() === "" ? undefined : errors[key]);
  const pageInvalid = PAGE_FIELDS.map((fields) => fields.some((key) => errors[key] !== undefined));

  const pageBlocked = [needsMap || pageInvalid[0], pageInvalid[1], pageInvalid[2], pageInvalid[3]];
  const canRun = !pageInvalid.some(Boolean) && !isRunning;
  const current = PAGES[page] ?? PAGES[0];

  /** 이 단계에서 빠졌거나 잘못된 첫 칸으로 데려간다. 고칠 것이 없으면 false */
  const alertInvalid = (pageIndex: number): boolean => {
    const key = (PAGE_FIELDS[pageIndex] ?? []).find((field) => errors[field] !== undefined);
    if (key === undefined) return false;
    alertAt(document.querySelector(`[data-field="${key}"]`), errors[key] ?? "필수 항목을 입력해 주세요.");
    return true;
  };

  const goNext = () => {
    if (!alertInvalid(page)) setPage(page + 1);
  };

  const run = () => {
    if (isRunning) return;
    // 지금 단계부터 보고, 앞 단계에 남은 오류가 있으면 그 단계로 돌아가 알린다
    const wrong = pageInvalid.findIndex(Boolean);
    if (wrong === -1) return onRunDiagnosis();
    if (wrong !== page) {
      keepScroll.current = true;
      setPage(wrong);
    }
    requestAnimationFrame(() => alertInvalid(wrong));
  };

  const updateField = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    onChangeForm((previous) => ({ ...previous, [key]: value }));

  const [areaMin, areaMax, areaNote] = category.areaRec;

  const areaValue = Number(formState.areaM2);
  const areaPyeong = areaValue > 0 ? (areaValue / 3.3058).toFixed(1) : null;

  return (
    <div className="mx-auto max-w-xl space-y-4">
      {/* 왼쪽 위 뒤로 가기: 앞 단계로, 첫 단계면 상권지도로 돌아간다. 아래 `이전` 버튼과 같은 동작이다 */}
      <BackButton
        onClick={page > 0 ? () => setPage(page - 1) : onBackToMap}
        label={page > 0 ? "이전" : "상권지도"}
        className="-mb-3"
      />
      <PageIntro
        eyebrow="창업 진단"
        title="이 자리 진단하기"
        aside={
          <button
            type="button"
            onClick={onPreviewResult}
            data-coach="diagnose-preview"
            className="flex min-h-11 shrink-0 items-center gap-1 rounded-xl border border-brand-200 bg-primary-soft px-2.5 text-sm font-bold text-primary transition-colors hover:bg-brand-100 sm:px-3"
          >
            {/* 375px 폭에서 제목이 두 줄로 밀리지 않게 휴대폰 폭에서는 아이콘을 뺀다 */}
            <Eye className="hidden size-4 sm:block" aria-hidden="true" />
            결과 미리보기
          </button>
        }
      />
      <div className="space-y-4">
        <StepProgress labels={STEP_LABELS} step={current.step} />

        <section className="rounded-3xl border border-border bg-card p-5 shadow-sm">
          <div
            key={page}
            className="space-y-5 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4 motion-safe:duration-300"
          >
            <div className="space-y-3">
              <h2
                ref={headingRef}
                tabIndex={-1}
                className="flex items-baseline gap-2 text-lg font-extrabold text-foreground outline-none"
              >
                {STEP_LABELS[current.step]}
                {current.sub && (
                  <span className="text-sm font-bold text-ink-500">
                    {current.sub} ({page === FIRST_PROFIT_PAGE ? 1 : 2}/2)
                  </span>
                )}
              </h2>
              {!needsMap && <MascotTip mood={page === 0 ? "happy" : "default"}>{current.tip}</MascotTip>}
            </div>

            {page === 0 && (
              <div className="space-y-5">
                {needsMap ? (
                  <div className="space-y-5 py-4 text-center">
                    <StreetScene className="mx-auto max-w-xs" />
                    <div className="space-y-1.5">
                      <p className="text-lg font-extrabold text-foreground">어느 자리를 진단할까요?</p>
                      <p className="text-[15px] text-ink-500">
                        상권과 업종을 고르면
                        <br />
                        여기서 바로 면적과 월 비용을 이어서 입력해요.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onChangePlace}
                      aria-haspopup="dialog"
                      data-coach="diagnose-main"
                      className="flex min-h-12 w-full items-center justify-center gap-1 rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
                    >
                      <MapPin className="size-5" aria-hidden="true" />
                      상권·업종 고르기
                      <ChevronRight className="size-5" aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <div
                    data-coach="diagnose-main"
                    className="flex items-start justify-between gap-3 rounded-2xl border border-border bg-secondary p-4"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <MapPin className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="font-bold text-foreground">
                          {neighborhood.name} · {category.label}
                        </p>
                        <p className="mt-0.5 text-sm text-ink-500 tabular-nums">
                          반경 {radiusM >= 1000 ? "1km" : `${radiusM}m`}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onChangePlace}
                      aria-haspopup="dialog"
                      className="min-h-11 shrink-0 rounded-xl border border-input bg-card px-3 text-sm font-bold text-ink-600 hover:border-brand-light hover:text-brand"
                    >
                      변경
                    </button>
                  </div>
                )}

                {!needsMap && (
                  <NumberField
                    label="매장 면적"
                    optional
                    unit="㎡"
                    increments={INC.area}
                    presets={[areaMin, Math.round((areaMin + areaMax) / 2), areaMax].map((value) => ({
                      value,
                      label: `${value}㎡ · ${Math.round(value / 3.3058)}평`,
                      shortLabel: `${value}㎡·${Math.round(value / 3.3058)}평`,
                    }))}
                    max={1000}
                    value={formState.areaM2}
                    onChange={(value) => updateField("areaM2", value)}
                    name="areaM2"
                    error={fieldError("areaM2")}
                    placeholder={`예: ${Math.round((areaMin + areaMax) / 2)}`}
                    note={
                      areaPyeong && (
                        <>
                          <strong className="font-bold text-brand">약 {areaPyeong}평</strong>. 면적을 넣으면 1년
                          생존확률에 위치 조건을 반영해요.
                        </>
                      )
                    }
                    // 값을 넣어도 설명은 그대로 둔다 (SCRUM-253)
                    description={`${category.label} 추천 ${areaMin}~${areaMax}㎡. 비워 두면 1년도 서울 같은 업종 기준으로 계산해요. ${areaNote}`}
                  />
                )}
              </div>
            )}

            <div className="space-y-5">
              {page === FIRST_PROFIT_PAGE && (
                <>
                  <NumberField
                    label="월세"
                    required
                    unit="만원"
                    increments={INC.monthlyMan}
                    value={formState.rentMan}
                    onChange={(value) => updateField("rentMan", value)}
                    name="rentMan"
                    error={fieldError("rentMan")}
                    labelAside={
                      <label className="-my-1.5 inline-flex min-h-11 cursor-pointer items-center gap-1.5 select-none">
                        <input
                          type="checkbox"
                          checked={formState.rentVatSeparate}
                          onChange={(e) => updateField("rentVatSeparate", e.target.checked)}
                          className="size-4 accent-brand"
                        />
                        <span className="text-xs text-ink-600">부가세(10%) 별도</span>
                      </label>
                    }
                  />
                  <NumberField
                    label="월 관리비"
                    optional
                    unit="만원"
                    increments={INC.monthlyMan}
                    value={formState.maintenanceMan}
                    onChange={(value) => updateField("maintenanceMan", value)}
                    name="maintenanceMan"
                    error={fieldError("maintenanceMan")}
                  />
                  <NumberField
                    label="보증금"
                    optional
                    unit="만원"
                    increments={INC.largeMan}
                    value={formState.depositMan}
                    onChange={(value) => updateField("depositMan", value)}
                    name="depositMan"
                    error={fieldError("depositMan")}
                    description="손익 계산에는 쓰지 않고, 돌려받는다고 가정해요."
                  />
                </>
              )}

              {page === OPERATING_PAGE && (
                <>
                  <NumberField
                    label="월 인건비"
                    required
                    unit="만원"
                    increments={INC.monthlyMan}
                    value={formState.laborMan}
                    onChange={(value) => updateField("laborMan", value)}
                    name="laborMan"
                    error={fieldError("laborMan")}
                  />
                  <NumberField
                    label="기타 고정비"
                    required
                    unit="만원"
                    increments={INC.monthlyMan}
                    value={formState.otherFixedMan}
                    onChange={(value) => updateField("otherFixedMan", value)}
                    name="otherFixedMan"
                    error={fieldError("otherFixedMan")}
                    description="통신비, 보험료, 소모품처럼 매달 나가는 돈이에요."
                  />
                  <NumberField
                    label="변동비율"
                    required
                    unit="%"
                    increments={INC.pct}
                    max={95}
                    value={formState.variableCostRate}
                    onChange={(value) => updateField("variableCostRate", value)}
                    description="매출에서 재료비 등으로 나가는 비율이에요. 0~95%"
                    name="variableCostRate"
                    error={fieldError("variableCostRate")}
                  />
                  <NumberField
                    label="예상 월매출"
                    optional
                    unit="만원"
                    increments={SALES_INC}
                    value={formState.expectedSalesMan}
                    onChange={(value) => updateField("expectedSalesMan", value)}
                    name="expectedSalesMan"
                    error={fieldError("expectedSalesMan")}
                    description="비워 두면 손익분기 매출만 계산하고, 월손익·손익분기 월세·예상 손실은 보여 주지 않아요."
                  />
                </>
              )}

              {page === LAST_PAGE && (
                <>
                  <NumberField
                    label="권리금"
                    optional
                    unit="만원"
                    increments={INC.largeMan}
                    value={formState.keyMoneyMan}
                    onChange={(value) => updateField("keyMoneyMan", value)}
                    name="keyMoneyMan"
                    error={fieldError("keyMoneyMan")}
                  />
                  <NumberField
                    label="시설·인테리어비"
                    optional
                    unit="만원"
                    increments={INC.largeMan}
                    value={formState.facilityCostMan}
                    onChange={(value) => updateField("facilityCostMan", value)}
                    name="facilityCostMan"
                    error={fieldError("facilityCostMan")}
                  />
                </>
              )}
            </div>
          </div>

          {!(needsMap && page === 0) && (
            <StickyActions className="mt-1 flex gap-2">
              {page > 0 && (
                <button
                  type="button"
                  onClick={() => setPage(page - 1)}
                  className="flex min-h-12 items-center justify-center gap-1 rounded-2xl border border-input bg-card px-4 font-bold text-ink-600"
                >
                  <ChevronLeft className="size-5" aria-hidden="true" />
                  이전
                </button>
              )}
              {page < LAST_PAGE ? (
                <button
                  type="button"
                  // 빈 칸이 있어도 누를 수 있다. 누르면 토스트로 알리고 그 칸으로 데려간다
                  aria-disabled={pageBlocked[page] || undefined}
                  onClick={goNext}
                  data-coach="diagnose-next"
                  className={cn(
                    "flex min-h-12 flex-1 items-center justify-center gap-1 rounded-2xl font-extrabold transition-colors",
                    pageBlocked[page]
                      ? "bg-line-strong text-ink-400"
                      : "bg-primary text-primary-foreground hover:bg-primary-hover",
                  )}
                >
                  다음
                  <ChevronRight className="size-5" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isRunning}
                  aria-disabled={!canRun || undefined}
                  onClick={run}
                  data-coach="diagnose-run"
                  className={cn(
                    "flex min-h-12 flex-1 items-center justify-center rounded-2xl font-extrabold transition-colors disabled:cursor-not-allowed",
                    canRun || isRunning
                      ? "bg-primary text-primary-foreground hover:bg-primary-hover"
                      : "bg-line-strong text-ink-400",
                  )}
                >
                  {isRunning ? "진단하고 있어요" : "진단하기"}
                </button>
              )}
            </StickyActions>
          )}
        </section>
      </div>
    </div>
  );
}
