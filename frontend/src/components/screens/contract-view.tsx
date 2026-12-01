"use client";

import { ArrowRight, ChevronLeft, ClipboardCheck, Copy, Landmark, Scale } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from "react";

import { SampleDataNotice } from "@/components/feedback/sample-data";
import { MascotTip } from "@/components/mascot";
import { Reveal } from "@/components/motion";
import { ChangeRow, ContractNotices } from "@/components/screens/contract-comparison";
import { ContractPreview } from "@/components/screens/contract-preview";
import { CONTRACT_STAGE_LABELS, ContractTermsForm } from "@/components/screens/contract-terms-form";
import { ContractUpload } from "@/components/screens/contract-upload";
import { PageIntro } from "@/components/screens/page-intro";
import { PolicyRow } from "@/components/screens/policy-screen";
import { StepProgress } from "@/components/screens/step-progress";
import { useContractDiagnosis } from "@/components/screens/use-contract-diagnosis";
import { isDiagnosisMockMode } from "@/lib/api/mock";
import { categoryLabel } from "@/lib/categories";
import {
  appliedFromFields,
  buildTermsRequest,
  contractPeriod,
  diagnosisHeadline,
  formatPeriod,
  penaltyOverlap,
  penaltySummary,
} from "@/lib/contract-terms";
import { reportDiagnosisId, restartsContract, type ContractDraft } from "@/lib/contract-upload";
import { calcLoss, calcProfit, formatMan, formatManAmount } from "@/lib/mock/startup/calc";
import { POLICIES, RISK_CLAUSES, createContractFields } from "@/lib/mock/startup/data";
import type {
  AppliedContract,
  Category,
  ContractField,
  ContractStage,
  CostParams,
  FormState,
  Neighborhood,
} from "@/lib/mock/startup/types";
import { parseContractQuery } from "@/lib/routes";
import { cn } from "@/lib/utils";

const STAGES: readonly ContractStage[] = ["upload", "review", "result"];
const STAGE_TITLES: Record<ContractStage, string> = {
  upload: "계약서를 올려 주세요",
  review: "뽑아낸 조건을 확인해 주세요",
  result: "계약서 조건을 반영했어요",
};
const noSubscribe = () => () => {};
/** 진단 입력에는 계약 기간이 없어 비교표에서 가정하는 값 */
const ASSUMED_TERM_MONTHS = 24;

type ContractViewProps = {
  neighborhood: Neighborhood;
  category: Category;
  formState: FormState;
  buildCostParams: (rentMan?: number | null) => CostParams;
  contractStage: ContractStage;
  setContractStage: (stage: ContractStage) => void;
  contractFields: ContractField[];
  setContractFields: (update: ContractField[] | ((previous: ContractField[]) => ContractField[])) => void;
  /** 올리기에서 넘긴 파일과 연결 진단. 분석기록에서 열었으면 null */
  contractDraft: ContractDraft | null;
  setContractDraft: (draft: ContractDraft) => void;
  appliedContract: AppliedContract | null;
  setAppliedContract: (contract: AppliedContract | null) => void;
  /** 연결한 진단의 결과로 간다. 연결한 진단이 없으면 null */
  onGoReport: (diagnosisId: string | null) => void;
  onGoPolicy: () => void;
  onGoGuide: () => void;
};

/** S06–S08 계약서 올리기 → 조건 확인 → 반영 결과 */
export function ContractView({
  neighborhood,
  category,
  formState,
  buildCostParams,
  contractStage,
  setContractStage,
  contractFields,
  setContractFields,
  contractDraft,
  setContractDraft,
  appliedContract,
  setAppliedContract,
  onGoReport,
  onGoPolicy,
  onGoGuide,
}: ContractViewProps) {
  const [reviewError, setReviewError] = useState("");
  const [copyMessage, setCopyMessage] = useState("");
  const [showCopyBox, setShowCopyBox] = useState(false);
  const search = useSyncExternalStore(
    noSubscribe,
    () => window.location.search,
    () => "",
  );
  const diagnosisId = parseContractQuery(new URLSearchParams(search))?.diagnosisId ?? null;

  const [uploadLinkId, setUploadLinkId] = useState<string | null>(null);

  // 진단 결과에서 이어서 오면 올리기부터 시작한다. 같은 진단의 계약을 보던 중이면 그 단계를 둔다.
  // 주소가 바뀔 때만 판단한다. 검토 중에 연결 정보가 바뀌어도 올리기로 되돌리지 않는다
  const enterFromDiagnosis = useEffectEvent((id: string) => {
    if (restartsContract(id, contractDraft)) setContractStage("upload");
  });
  useEffect(() => {
    if (diagnosisId) enterFromDiagnosis(diagnosisId);
  }, [diagnosisId]);
  const stageIndex = Math.max(0, STAGES.indexOf(contractStage));
  // 전후 비교는 진단에 연결한 계약만 보여 준다. 분석기록에서 다시 연 결과는 연결을 알 수 없다 (SCRUM-224)
  const linked = Boolean(contractDraft?.diagnosisId);
  const title = contractStage === "result" && !linked ? "확인한 계약이에요" : STAGE_TITLES[contractStage];

  const goStage = (stage: ContractStage) => {
    setContractStage(stage);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // 이 화면의 조건·특약·손익은 예시 계약서의 값이다. 올린 계약서는 /contract/review?id= 에서 확인한다
  const showExample = (draft: ContractDraft) => {
    setContractFields(createContractFields());
    setContractDraft(draft);
    setReviewError("");
    goStage("review");
  };

  const diagnosis = useContractDiagnosis(contractStage === "upload" ? null : (contractDraft?.diagnosisId ?? null));
  const headline = contractDraft ? diagnosisHeadline(diagnosis) : "분석기록에서 다시 연 결과예요";

  const baseParams = useMemo(() => buildCostParams(null), [buildCostParams]);
  const contractParams = useMemo<CostParams>(() => {
    if (!appliedContract) return baseParams;
    const toKrw = (man: number | string | undefined, fallback: number) =>
      man !== undefined ? Math.round(10000 * Number(man)) : fallback;
    return {
      ...baseParams,
      rentKrw: toKrw(appliedContract.rent, baseParams.rentKrw),
      maintenanceKrw: toKrw(appliedContract.mgmt, baseParams.maintenanceKrw),
      rentVatSeparate:
        appliedContract.vat !== undefined ? String(appliedContract.vat).includes("별도") : baseParams.rentVatSeparate,
      annualEscalationPct:
        appliedContract.raise !== undefined ? Number(appliedContract.raise) : baseParams.annualEscalationPct,
      remainingObligationMonths:
        appliedContract.term !== undefined
          ? Math.max(0, Number(appliedContract.term) - baseParams.exitMonth)
          : baseParams.remainingObligationMonths,
      penaltyOverlapsRent: penaltyOverlap(appliedContract, baseParams.penaltyOverlapsRent),
      restorationKrw: toKrw(appliedContract.restore, baseParams.restorationKrw),
    };
  }, [baseParams, appliedContract]);
  const baseProfit = useMemo(() => calcProfit(baseParams), [baseParams]);
  const contractProfit = useMemo(() => calcProfit(contractParams), [contractParams]);
  const baseLoss = useMemo(() => calcLoss(baseParams), [baseParams]);
  const contractLoss = useMemo(() => calcLoss(contractParams), [contractParams]);

  const questionTarget =
    diagnosis.kind === "ready" ? ` · ${diagnosis.address} · ${categoryLabel(diagnosis.categoryId)}` : "";
  const brokerQuestions =
    `[예시 데이터 · 계약 전 중개사 확인 질문${questionTarget}]\n` +
    RISK_CLAUSES.map((clause, index) => `${index + 1}. (${clause.title}) ${clause.question}`).join("\n");
  const copyQuestions = async () => {
    try {
      if (!navigator.clipboard) throw Error("Clipboard unavailable");
      await navigator.clipboard.writeText(brokerQuestions);
      setCopyMessage(`중개사에게 물어볼 질문 ${RISK_CLAUSES.length}개를 복사했어요.`);
    } catch {
      setShowCopyBox(true);
      setCopyMessage("자동 복사가 막혀 있어요. 아래 글을 직접 복사해 주세요.");
    }
  };

  const applyContract = () => {
    // 예시 계약서도 서버(A17)와 같은 필수 조건·값 검사를 한다
    const { error } = buildTermsRequest(contractFields);
    if (error) {
      setReviewError(error);
      return;
    }
    setAppliedContract(appliedFromFields(contractFields));
    goStage("result");
  };

  const appliedPeriod =
    typeof appliedContract?.start === "string" && typeof appliedContract.end === "string"
      ? contractPeriod(appliedContract.start, appliedContract.end)
      : null;
  const appliedTerm = appliedPeriod
    ? `${formatPeriod(appliedPeriod)} (${appliedContract?.start} ~ ${appliedContract?.end})`
    : appliedContract?.term !== undefined
      ? `${appliedContract.term}개월`
      : undefined;

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PageIntro
        eyebrow="계약서 검토"
        title={title}
        description={contractStage === "upload" ? "사진이나 PDF로 올려 주세요" : headline}
        mood={contractStage === "result" ? "happy" : "default"}
        aside={
          <button
            type="button"
            onClick={() => onGoReport(reportDiagnosisId(contractStage, uploadLinkId, contractDraft))}
            className="min-h-11 shrink-0 rounded-xl border border-input bg-card px-3 text-sm font-bold text-ink-600 hover:border-brand-light hover:text-brand"
          >
            진단 결과
          </button>
        }
      />

      <StepProgress labels={CONTRACT_STAGE_LABELS} step={stageIndex} />

      {contractStage !== "upload" && (
        <SampleDataNotice>
          올린 파일은 분석되지 않았어요. 아래 조건·특약·손익은 예시 계약서의 값이에요.
          {contractDraft?.diagnosisId && isDiagnosisMockMode() && " 연결한 진단 정보도 예시예요."} 판단에 쓰지 마세요.
        </SampleDataNotice>
      )}

      {contractStage === "upload" && (
        <section
          key="upload"
          className="space-y-5 rounded-3xl border border-border bg-card p-5 shadow-sm motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4 motion-safe:duration-300"
        >
          <ContractUpload
            key={search}
            diagnosisId={diagnosisId}
            onShowExample={showExample}
            onAccepted={setContractDraft}
            onLinkChange={setUploadLinkId}
          />
        </section>
      )}

      {contractStage === "review" && (
        <>
          <ContractPreview source="example" files={contractDraft?.files ?? []} />
          <section
            key="review"
            className="space-y-5 rounded-3xl border border-border bg-card p-5 shadow-sm motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4 motion-safe:duration-300"
          >
            <ContractTermsForm
              fields={contractFields}
              onChange={(update) => {
                setContractFields(update);
                setReviewError("");
              }}
              error={reviewError}
              submitLabel="확인한 조건 반영하기"
              onSubmit={applyContract}
              backLabel="이전"
              onBack={() => goStage("upload")}
            />
          </section>
        </>
      )}

      {contractStage === "result" && appliedContract && (
        <div
          key="result"
          className="space-y-4 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4 motion-safe:duration-300"
        >
          {!linked && (
            <section
              role="status"
              className="space-y-1 rounded-3xl border border-warning-line bg-warning-soft p-5 text-sm text-ink-600"
            >
              <p className="font-bold text-warning-700">전후 비교를 보여 주지 않아요</p>
              <p>
                {contractDraft
                  ? "진단에 연결되지 않은 계약이에요. 전후 비교는 진단에 연결한 계약만 보여 줘요."
                  : "분석기록에서 다시 연 결과는 진단 연결을 확인할 수 없어요."}
              </p>
            </section>
          )}

          {linked && (
            <>
              <section className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-sm">
                <h2 className="font-extrabold text-foreground">내 입력과 계약서 조건 비교</h2>
                <p className="text-xs text-ink-500">
                  ‘내 입력’과 아래 손익은 지금 화면의 입력값({neighborhood.name} · {category.label}) 기준이에요. 연결한
                  진단의 값으로 계산한 것이 아니에요.
                  {typeof appliedContract.penalty === "number" && " 위약금 금액은 이 손익 계산에 넣지 않았어요."}
                </p>
                <ul className="divide-y divide-border">
                  {[
                    compareMan("보증금", Number(formState.depositMan) || 0, appliedContract.deposit),
                    compareMan("월세", Number(formState.rentMan) || 0, appliedContract.rent),
                    compareMan("월 관리비", Number(formState.maintenanceMan) || 0, appliedContract.mgmt),
                    compareText("월세 부가세", formState.rentVatSeparate ? "별도" : "포함", appliedContract.vat),
                    compareNumber("연 인상률", Number(formState.annualEscalationPct) || 0, appliedContract.raise, "%"),
                    comparePeriod(appliedTerm, appliedContract.term, appliedPeriod?.days ?? 0),
                    compareText(
                      "중도해지 위약금",
                      formatManAmount(Number(formState.penaltyMan) || 0),
                      penaltySummary(appliedContract),
                    ),
                    compareMan("원상복구비", Number(formState.restorationMan) || 0, appliedContract.restore),
                  ].map((row) => (
                    <li key={row.label} className="flex items-start justify-between gap-3 py-3">
                      <span className="text-sm font-bold text-foreground">{row.label}</span>
                      <span className="text-right tabular-nums">
                        <span className="block text-sm">
                          <span className="text-ink-400">{row.mine}</span>
                          <ArrowRight className="mx-1 inline size-3.5 text-ink-300" aria-label="에서" />
                          <span className={cn("font-bold", row.changed ? "text-primary" : "text-foreground")}>
                            {row.contract ?? "확인 안 함"}
                          </span>
                        </span>
                        {row.diff && (
                          <span
                            className={cn(
                              "mt-0.5 inline-block rounded-full px-2 py-0.5 text-xs font-bold",
                              row.changed ? "bg-warning-soft text-warning-700" : "bg-muted text-ink-500",
                            )}
                          >
                            {row.diff}
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>

              <section className="space-y-4 rounded-3xl border border-border bg-card p-5 shadow-sm">
                <h2 className="font-extrabold text-foreground">손익 전후 변화</h2>
                <MascotTip mood="happy">{resultSummary(baseProfit.bepSalesKrw, contractProfit.bepSalesKrw)}</MascotTip>
                <ul className="space-y-2.5">
                  {[
                    {
                      label: "손익분기 매출",
                      before: baseProfit.bepSalesKrw,
                      after: contractProfit.bepSalesKrw,
                      lowerIsBetter: true,
                    },
                    {
                      label: "예상 월손익",
                      before: baseProfit.expectedMonthlyProfitKrw,
                      after: contractProfit.expectedMonthlyProfitKrw,
                      lowerIsBetter: false,
                    },
                    {
                      label: `${baseParams.exitMonth}개월 차에 그만두면 예상 손실`,
                      before: baseLoss.hasSales ? baseLoss.totalConservativeLossKrw : null,
                      after: contractLoss.hasSales ? contractLoss.totalConservativeLossKrw : null,
                      lowerIsBetter: true,
                    },
                  ].map((row, index) => (
                    <Reveal as="li" key={row.label} delay={index * 100}>
                      <ChangeRow {...row} delay={index * 100} />
                    </Reveal>
                  ))}
                </ul>
              </section>

              <section className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-sm">
                <h2 className="font-extrabold text-foreground">계산 가정</h2>
                <ul className="list-disc space-y-1 pl-5 text-sm text-ink-600">
                  <li>
                    {baseParams.exitMonth}개월 차에 그만두고, 남은 의무 기간은 반영 전{" "}
                    {baseParams.remainingObligationMonths}개월 · 반영 후 {contractParams.remainingObligationMonths}
                    개월이에요.
                  </li>
                  <li>권리금과 시설비는 회수하지 못하고, 보증금은 돌려받는다고 봤어요.</li>
                  {contractParams.penaltyOverlapsRent && (
                    <li>위약금과 남은 월세는 겹치는 부담으로 보고 큰 값만 더했어요.</li>
                  )}
                  <li>인상률은 2년 차부터 반영해요.</li>
                </ul>
                <ContractNotices />
              </section>
            </>
          )}

          <section className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <h2 className="font-extrabold text-foreground">꼭 확인할 특약 {RISK_CLAUSES.length}건</h2>
              <button
                type="button"
                onClick={copyQuestions}
                className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-primary px-3 text-sm font-bold text-primary-foreground hover:bg-primary-hover"
              >
                <Copy className="size-4" aria-hidden="true" />
                질문 복사
              </button>
            </div>
            <p className="flex items-start gap-2 rounded-2xl bg-secondary p-3 text-xs text-ink-500">
              <Scale className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              법률 자문이 아닌 검토 보조예요. 환산보증금 등에 따라 적용이 달라 위법 여부는 단정하지 않아요.
            </p>
            {copyMessage && (
              <p
                role="status"
                className="rounded-2xl border border-success-line bg-success-soft px-4 py-3 text-sm font-bold text-success-700"
              >
                {copyMessage}
              </p>
            )}
            {showCopyBox && (
              <textarea
                readOnly
                value={brokerQuestions}
                rows={5}
                aria-label="중개사 확인 질문"
                className="w-full rounded-2xl border border-line-strong bg-secondary p-3 text-base text-foreground"
              />
            )}
            <ul className="space-y-3">
              {RISK_CLAUSES.map((clause, index) => {
                const high = clause.severity === "high";
                return (
                  <Reveal
                    as="li"
                    key={clause.id}
                    delay={index * 80}
                    className={cn(
                      "space-y-2.5 rounded-2xl border p-4",
                      high ? "border-destructive-line" : "border-warning-line",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-extrabold text-foreground">{clause.title}</h3>
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-2 py-0.5 text-xs font-bold",
                          high ? "bg-destructive-soft text-destructive-700" : "bg-warning-soft text-warning-700",
                        )}
                      >
                        {high ? "주의 높음" : "주의 보통"}
                      </span>
                    </div>
                    <p className="rounded-xl bg-secondary px-3 py-2 text-sm text-ink-600">“{clause.source}”</p>
                    <dl className="space-y-1.5 text-sm">
                      <div>
                        <dt className="text-xs font-bold text-ink-400">왜 확인해야 하나요</dt>
                        <dd className="text-foreground">{clause.reason}</dd>
                      </div>
                      <div>
                        <dt className="text-xs font-bold text-ink-400">확인할 내용</dt>
                        <dd className="text-foreground">{clause.checkPoint}</dd>
                      </div>
                      <div className="rounded-xl bg-primary-soft px-3 py-2">
                        <dt className="text-xs font-bold text-primary">중개사에게 물어볼 질문</dt>
                        <dd className="font-bold text-foreground">{clause.question}</dd>
                      </div>
                    </dl>
                  </Reveal>
                );
              })}
            </ul>
          </section>

          <section className="space-y-4 rounded-3xl border border-brand-200 bg-primary-soft p-5">
            <div>
              <h2 className="font-extrabold text-foreground">다음으로 지원정책을 확인해 보세요</h2>
              <p className="mt-1 text-sm text-ink-600">
                계약 전에 자금·보증을 알아 두면 보증금과 시설비 부담을 줄일 수 있어요.
              </p>
            </div>
            <ul className="space-y-2">
              {POLICIES.filter((policy) => ["자금", "보증", "컨설팅"].includes(policy.cat)).map((policy, index) => (
                <Reveal as="li" key={policy.title} delay={index * 60}>
                  <PolicyRow policy={policy} />
                </Reveal>
              ))}
            </ul>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onGoGuide}
                className="flex min-h-12 items-center justify-center gap-1.5 rounded-2xl border border-input bg-card px-4 font-bold text-ink-700"
              >
                <ClipboardCheck className="size-4" aria-hidden="true" />
                체크리스트
              </button>
              <button
                type="button"
                onClick={onGoPolicy}
                className="flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
              >
                <Landmark className="size-4" aria-hidden="true" />
                지원정책 전체 보기
              </button>
            </div>
          </section>

          <button
            type="button"
            onClick={() => goStage("review")}
            className="flex min-h-12 w-full items-center justify-center gap-1 rounded-2xl border border-input bg-card font-bold text-ink-600"
          >
            <ChevronLeft className="size-5" aria-hidden="true" />
            조건 다시 고치기
          </button>
        </div>
      )}
    </div>
  );
}

/** 결과 한 줄 요약. 계약하라·말라고 단정하지 않는다. */
function resultSummary(before: number, after: number): string {
  const diff = after - before;
  if (Math.abs(diff) < 10000)
    return "계약서 조건을 넣어도 손익분기 매출은 거의 그대로예요. 아래 특약은 꼭 확인해 보세요.";
  return `계약서 조건을 넣으니 손익분기 매출이 월 ${formatMan(Math.abs(diff))} ${diff > 0 ? "늘었어요" : "줄었어요"}. 아래 특약도 확인해 보세요.`;
}

type CompareRow = { label: string; mine: string; contract?: string; diff?: string; changed: boolean };

function compareMan(label: string, mine: number, contract: number | string | undefined): CompareRow {
  if (contract === undefined || contract === "") return { label, mine: formatManAmount(mine), changed: false };
  const value = Number(contract);
  const diff = value - mine;
  return {
    label,
    mine: formatManAmount(mine),
    contract: formatManAmount(value),
    diff: diff === 0 ? "같음" : `${diff > 0 ? "+" : ""}${formatManAmount(diff)}`,
    changed: diff !== 0,
  };
}

function compareNumber(label: string, mine: number, contract: number | string | undefined, unit: string): CompareRow {
  if (contract === undefined || contract === "") return { label, mine: `${mine}${unit}`, changed: false };
  const value = Number(contract);
  const diff = Math.round((value - mine) * 100) / 100;
  return {
    label,
    mine: `${mine}${unit}`,
    contract: `${value}${unit}`,
    diff: diff === 0 ? "같음" : `${diff > 0 ? "+" : ""}${diff}${unit}p`,
    changed: diff !== 0,
  };
}

/** 계약 기간은 날짜가 붙은 글자가 아니라 개월 수로 비교한다. 내 입력은 24개월 가정이다 */
function comparePeriod(contract: string | undefined, months: number | string | undefined, days: number): CompareRow {
  const row = { label: "계약 기간", mine: `${ASSUMED_TERM_MONTHS}개월 (가정)` };
  if (contract === undefined) return { ...row, changed: false };
  const changed = Number(months) !== ASSUMED_TERM_MONTHS || days !== 0;
  return { ...row, contract, diff: changed ? "다름" : "같음", changed };
}

function compareText(label: string, mine: string, contract: number | string | undefined): CompareRow {
  if (contract === undefined || contract === "") return { label, mine, changed: false };
  const changed = String(contract) !== mine;
  return { label, mine, contract: String(contract), diff: changed ? "다름" : "같음", changed };
}
