"use client";

import { ChevronLeft, ClipboardCheck, Eye, Landmark, LockKeyhole } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from "react";

import { BackButton } from "@/components/layout/page-back-button";
import { useRequireLogin } from "@/components/auth/login-required";
import { SampleDataNotice } from "@/components/feedback/sample-data";
import { Reveal } from "@/components/motion";
import { ContractComparison } from "@/components/screens/contract-comparison";
import { ContractExitForm } from "@/components/screens/contract-exit-form";
import { ContractFindingList, FindingsDisclaimer } from "@/components/screens/contract-findings";
import { ContractPreview } from "@/components/screens/contract-preview";
import { ContractQuestionActions } from "@/components/screens/contract-question-actions";
import { ContractRecordList } from "@/components/screens/contract-record-list";
import { CONTRACT_STAGE_LABELS, ContractTermsForm } from "@/components/screens/contract-terms-form";
import { ContractUpload } from "@/components/screens/contract-upload";
import { PageIntro } from "@/components/screens/page-intro";
import { PolicyRow } from "@/components/screens/policy-screen";
import { StepProgress } from "@/components/screens/step-progress";
import { useContractDiagnosis } from "@/components/screens/use-contract-diagnosis";
import { isDiagnosisMockMode } from "@/lib/api/mock";
import { categoryLabel } from "@/lib/categories";
import { exampleFindingCard } from "@/lib/contract-findings";
import { showsContractRecords } from "@/lib/contract-records";
import { exitFormFrom, type ExitFormErrors } from "@/lib/contract-apply";
import { PREVIEW_DIAGNOSIS, previewApplication, previewAppliedContract } from "@/lib/contract-preview";
import { appliedFromFields, diagnosisHeadline } from "@/lib/contract-terms";
import { reportDiagnosisId, restartsContract, type ContractDraft } from "@/lib/contract-upload";
import { formatManAmount } from "@/lib/mock/startup/calc";
import { POLICIES, RISK_CLAUSES, createContractFields } from "@/lib/mock/startup/data";
import type { AppliedContract, ContractField, ContractStage } from "@/lib/mock/startup/types";
import { parseContractQuery } from "@/lib/routes";
import { useSessionStatus } from "@/lib/use-session";

const STAGES: readonly ContractStage[] = ["upload", "review", "result"];
const STAGE_TITLES: Record<ContractStage, string> = {
  upload: "계약서를 올려 주세요",
  review: "뽑아낸 조건을 확인해 주세요",
  result: "계약서 조건을 반영했어요",
};
const noSubscribe = () => () => {};
/** 진단 입력에는 계약 기간이 없어 비교표에서 가정하는 값 */
/** 미리보기의 종료 조건 칸은 누를 수 없어 오류도 바꾸는 동작도 없다 */
const NO_EXIT_ERRORS: ExitFormErrors = {};
const noop = () => {};

type ContractViewProps = {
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
  // 정적 HTML 에서는 주소를 알 수 없어 null 이다
  const search = useSyncExternalStore(
    noSubscribe,
    () => window.location.search,
    () => null,
  );
  const { diagnosisId } = parseContractQuery(new URLSearchParams(search ?? ""));
  // 로그아웃 상태에서는 예시 계약서 흐름만 연다. 계약·진단 API 를 부르지 않는다 (SCRUM-325)
  const guest = useSessionStatus() !== "logged_in";

  const [uploadLinkId, setUploadLinkId] = useState<string | null>(null);
  /** 계약서가 접수될 때마다 올려 기록 목록을 다시 불러온다 */
  const [acceptedCount, setAcceptedCount] = useState(0);

  // 진단 결과에서 이어서 오면 올리기부터 시작한다. 같은 진단의 계약을 보던 중이면 그 단계를 둔다.
  // 주소가 바뀔 때만 판단한다. 검토 중에 연결 정보가 바뀌어도 올리기로 되돌리지 않는다
  const enterFromDiagnosis = useEffectEvent((id: string) => {
    if (restartsContract(id, contractDraft)) setContractStage("upload");
  });
  useEffect(() => {
    if (diagnosisId) enterFromDiagnosis(diagnosisId);
  }, [diagnosisId]);
  const reportId = reportDiagnosisId(contractStage, uploadLinkId, contractDraft);
  const stageIndex = Math.max(0, STAGES.indexOf(contractStage));
  // 전후 비교는 진단에 연결한 계약만 보여 준다. 분석기록에서 다시 연 결과는 연결을 알 수 없다 (SCRUM-224)
  const title = STAGE_TITLES[contractStage];

  const goStage = (stage: ContractStage) => {
    setContractStage(stage);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // 이 화면의 조건·조항·손익은 예시 계약서의 값이다. 올린 계약서는 /contract/review?id= 에서 확인한다.
  // 결과 미리보기: 진단의 결과 미리보기처럼 조건을 고치지 않고 예시 계약서의 반영 결과를 바로 보여 준다 (SCRUM-372)
  const showExample = (draft: ContractDraft) => {
    setContractFields(createContractFields());
    setContractDraft(draft);
    setAppliedContract(previewAppliedContract());
    goStage("result");
  };
  const previewResult = () => showExample({ files: [], diagnosisId: uploadLinkId, contractId: null });

  const diagnosis = useContractDiagnosis(
    contractStage === "upload" || guest ? null : (contractDraft?.diagnosisId ?? null),
  );
  // 결과 미리보기는 늘 예시 진단 × 예시 계약서라 연결한 진단과 상관없이 같은 설명을 쓴다
  const headline =
    contractStage === "result"
      ? "예시 진단에 예시 계약서 조건을 반영한 결과예요"
      : contractDraft
        ? diagnosisHeadline(diagnosis)
        : "마이페이지에서 다시 연 결과예요";
  const previewResultApplication = useMemo(
    () => (appliedContract ? previewApplication(appliedContract) : null),
    [appliedContract],
  );

  /** 폼이 서버(A17)와 같은 필수 조건·값 검사를 마친 조건을 넘긴다. 예시는 저장하지 않아 확인 팝업 없이 반영한다 */
  const applyContract = (confirmed: ContractField[]) => {
    setContractFields(confirmed);
    setAppliedContract(appliedFromFields(confirmed));
    goStage("result");
  };

  return (
    <div className="mx-auto max-w-xl space-y-4">
      {/* 왼쪽 위 뒤로 가기: 예시 계약서의 조건 확인·결과 미리보기에서 올리기 단계로 돌아간다 */}
      {contractStage !== "upload" && (
        <BackButton onClick={() => goStage("upload")} label="처음으로" className="-mb-3" />
      )}
      <PageIntro
        eyebrow="계약서 검토"
        title={title}
        description={contractStage !== "upload" ? headline : "임대차 계약서를 찍어 올리면 조건과 조항을 정리해 드려요."}
        mood={contractStage === "result" ? "happy" : "default"}
        aside={
          contractStage === "upload" || reportId !== null ? (
            <div className="flex shrink-0 items-center gap-2">
              {/* 올리기 단계에서는 진단 입력과 같은 자리·모양으로 예시 결과를 바로 볼 수 있다 (SCRUM-372) */}
              {contractStage === "upload" && (
                <button
                  type="button"
                  onClick={previewResult}
                  data-coach="contract-preview"
                  className="flex min-h-11 shrink-0 items-center gap-1 rounded-xl border border-brand-200 bg-primary-soft px-2.5 text-sm font-bold text-primary transition-colors hover:bg-brand-100 sm:px-3"
                >
                  {/* 375px 폭에서 제목이 밀리지 않게 휴대폰 폭에서는 아이콘을 뺀다 */}
                  <Eye className="hidden size-4 sm:block" aria-hidden="true" />
                  결과 미리보기
                </button>
              )}
              {/* 진단에서 이어 오거나 계약에 진단이 연결됐을 때만 진단 결과로 돌아갈 수 있다 */}
              {reportId !== null && (
                <button
                  type="button"
                  onClick={() => onGoReport(reportId)}
                  data-coach="contract-report"
                  className="min-h-11 shrink-0 rounded-xl border border-input bg-card px-3 text-sm font-bold text-ink-600 hover:border-brand-light hover:text-brand"
                >
                  진단 결과
                </button>
              )}
            </div>
          ) : undefined
        }
      />

      <StepProgress labels={CONTRACT_STAGE_LABELS} step={stageIndex} />

      {contractStage === "result" && (
        // 진단의 결과 미리보기와 같은 안내. 조건을 고치지 않고 예시 계약서의 결과를 바로 보여 준다 (SCRUM-372)
        <div
          role="note"
          className="flex items-start gap-2 rounded-2xl border border-brand-200 bg-primary-soft px-4 py-3 text-sm text-foreground"
        >
          <Eye className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          <span>
            <b>미리보기 · 예시 결과예요.</b> 계약서를 올리면 내 계약 조건으로 이런 결과를 받아요.
            {contractDraft?.diagnosisId && isDiagnosisMockMode() && " 연결한 진단 정보도 예시예요."}
            {guest && " 로그인하면 내 계약서를 올려 검토할 수 있어요."}
          </span>
        </div>
      )}
      {contractStage === "review" && (
        <SampleDataNotice>
          올린 파일은 분석되지 않았어요. 아래 조건·조항·손익은 예시 계약서의 값이에요.
          {contractDraft?.diagnosisId && isDiagnosisMockMode() && " 연결한 진단 정보도 예시예요."} 판단에 쓰지 마세요.
          {guest && " 로그인하면 내 계약서를 올려 검토할 수 있어요."}
        </SampleDataNotice>
      )}

      {contractStage === "upload" && (
        <section
          key="upload"
          aria-label="계약서 올리기"
          className="scroll-mt-20 space-y-5 rounded-3xl border border-border bg-card p-5 shadow-sm motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4 motion-safe:duration-300"
        >
          <ContractUpload
            key={search ?? ""}
            diagnosisId={diagnosisId}
            onShowExample={showExample}
            onAccepted={(draft) => {
              setContractDraft(draft);
              setAcceptedCount((count) => count + 1);
            }}
            onLinkChange={setUploadLinkId}
          />
        </section>
      )}

      {/* 올리기가 이 화면의 주 행동이라 먼저 두고, 지난 기록은 그 아래에 둔다 */}
      {showsContractRecords(contractStage, search) &&
        (guest ? <GuestContractRecords /> : <ContractRecordList key={acceptedCount} />)}

      {contractStage === "review" && (
        <>
          <ContractPreview source="example" files={contractDraft?.files ?? []} />
          <section
            key="review"
            data-coach="contract-terms"
            className="space-y-5 rounded-3xl border border-border bg-card p-5 shadow-sm motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4 motion-safe:duration-300"
          >
            <ContractTermsForm
              fields={contractFields}
              onChange={setContractFields}
              error={null}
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
          data-coach="contract-result"
          className="space-y-4 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4 motion-safe:duration-300"
        >
          {/*
            미리보기는 진단 연결과 상관없이 실제 결과 화면(S08, contract-server-result)과 같은 순서·같은 부품으로
            예시 진단 × 예시 계약서의 결과를 보여 준다: 예시 진단 → 조건 차이 → 손익 전후 → 계산 가정 → 종료 조건 → 조항
          */}
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-2xl border border-border bg-card px-4 py-3 text-sm text-ink-600">
            <span className="rounded-md bg-secondary px-1.5 py-0.5 text-xs font-bold text-ink-500">예시 진단</span>
            <span className="font-bold text-foreground">{PREVIEW_DIAGNOSIS.place}</span>·
            <span>{categoryLabel(PREVIEW_DIAGNOSIS.categoryId)}</span>·
            <span className="tabular-nums">월세 {formatManAmount(PREVIEW_DIAGNOSIS.rentMan)}</span>
          </p>
          {previewResultApplication && (
            <>
              <ContractComparison application={previewResultApplication} />
              {/* 미리보기라 칸과 버튼은 누를 수 없게 흐리게 둔다. 계약서를 올리면 직접 바꿔 다시 계산한다 */}
              <div data-coach="contract-exit" className="space-y-2">
                <p className="px-1 text-xs text-ink-500">
                  미리보기에서는 종료 조건을 바꿀 수 없어요. 내 계약서를 올리면 그만두는 시점을 바꿔 다시 계산할 수
                  있어요.
                </p>
                <div inert aria-hidden="true" className="opacity-60 select-none">
                  <ContractExitForm
                    title="종료 조건 바꿔 다시 계산"
                    form={exitFormFrom(previewResultApplication.exit)}
                    errors={NO_EXIT_ERRORS}
                    failure={null}
                    submitting={false}
                    disabled
                    submitLabel="다시 계산하기"
                    secondary
                    onChange={noop}
                    onSubmit={noop}
                  />
                </div>
              </div>
            </>
          )}

          <section
            data-coach="contract-clauses"
            className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-sm"
          >
            <h2 className="font-extrabold text-foreground">꼭 확인할 조항 {RISK_CLAUSES.length}건</h2>
            <FindingsDisclaimer />
            <ContractQuestionActions
              cards={RISK_CLAUSES.map(exampleFindingCard)}
              sample
              target={diagnosis.kind === "ready" ? [diagnosis.address, categoryLabel(diagnosis.categoryId)] : []}
            />
            <ContractFindingList cards={RISK_CLAUSES.map(exampleFindingCard)} />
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

          {/* 미리보기라 조건을 고치러 가지 않는다. 진단 미리보기처럼 올리기로 돌아간다 (SCRUM-372) */}
          <button
            type="button"
            onClick={() => goStage("upload")}
            className="flex min-h-12 w-full items-center justify-center gap-1 rounded-2xl border border-input bg-card font-bold text-ink-600"
          >
            <ChevronLeft className="size-5" aria-hidden="true" />
            계약서 올리기로 돌아가기
          </button>
        </div>
      )}
    </div>
  );
}

/** 로그아웃 상태에서 내 계약서 검토 기록(A32) 대신 두는 자리. 누르면 로그인 창을 띄우고 이 화면으로 돌아온다 */
function GuestContractRecords() {
  const { openLogin } = useRequireLogin();
  return (
    <section aria-labelledby="contract-records" className="space-y-3 rounded-3xl border bg-card p-5 shadow-sm">
      <h2 id="contract-records" className="text-base font-extrabold text-foreground">
        내 계약서 검토 기록
      </h2>
      <p className="text-sm text-ink-500">로그인하면 지난번에 올린 계약서와 확인한 조건을 다시 볼 수 있어요.</p>
      <button
        type="button"
        onClick={() => openLogin(undefined, "내 계약서 검토 기록")}
        className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-input bg-card px-4 text-sm font-bold text-ink-700"
      >
        <LockKeyhole className="size-4" aria-hidden="true" />
        로그인하고 기록 보기
      </button>
    </section>
  );
}
