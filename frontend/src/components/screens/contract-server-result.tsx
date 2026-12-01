"use client";

import Link from "next/link";
import { useState } from "react";

import { SampleDataNotice } from "@/components/feedback/sample-data";
import { ContractComparison } from "@/components/screens/contract-comparison";
import { ContractExitForm } from "@/components/screens/contract-exit-form";
import {
  CONTRACT_ACTION_CLASS,
  ContractAction,
  ContractFrame,
  ContractNotice,
  type ContractFrameProps,
} from "@/components/screens/contract-frame";
import { ContractFindings } from "@/components/screens/contract-findings";
import { ContractAnalysisStatus, type AnalysisActions } from "@/components/screens/contract-progress";
import { ContractLoadView } from "@/components/screens/contract-server-review";
import { useContractDetail } from "@/components/screens/use-contract-detail";
import { useContractDiagnosis } from "@/components/screens/use-contract-diagnosis";
import { applyContract, type ContractDetail } from "@/lib/api/contracts";
import { isMockMode } from "@/lib/api/mock";
import {
  buildApplyRequest,
  EMPTY_EXIT_FORM,
  exitFormFrom,
  resultStage,
  type ExitFormErrors,
  type ResultStage,
} from "@/lib/contract-apply";
import { applyFailure, type FailureMessage } from "@/lib/contract-failure";
import type { PollState } from "@/lib/contract-progress";
import { diagnosisHeadline } from "@/lib/contract-terms";
import { contractReviewHref } from "@/lib/routes";

const RESULT_FRAME: ContractFrameProps = { title: "계약 조건을 반영한 손익", step: 2 };

type ResultActions = {
  /** 조회를 쓸 수 없을 때 사용자가 고르면 예시 계약서의 조건 확인으로 간다 */
  onShowExample: () => void;
  onUploadNew: () => void;
};

/**
 * S08 올린 계약서의 반영 결과 (A16 조회 → A18 반영).
 * 계약 내용은 이 화면의 상태에만 두고 브라우저 저장소나 분석기록에 남기지 않는다.
 */
export function ContractServerResult({
  contractId,
  onShowExample,
  onUploadNew,
  onReupload,
}: ResultActions & {
  onReupload: AnalysisActions["onReupload"];
  /** 주소의 `id` 형식이 틀리면 null */
  contractId: string | null;
}) {
  const { current, retry, poll, checkNow } = useContractDetail(contractId);

  if (!contractId) {
    return (
      <ContractFrame {...RESULT_FRAME}>
        <ContractNotice title="계약을 찾을 수 없어요" description="주소를 다시 확인해 주세요.">
          <ContractAction onClick={onUploadNew}>새로 올리기</ContractAction>
        </ContractNotice>
      </ContractFrame>
    );
  }
  if (!current) {
    return (
      <ContractFrame {...RESULT_FRAME}>
        <p role="status" className="rounded-2xl bg-secondary px-4 py-3 text-sm text-ink-500">
          계약을 불러오는 중이에요…
        </p>
      </ContractFrame>
    );
  }
  if (current.failure) {
    return (
      <ContractLoadView
        frame={RESULT_FRAME}
        failure={current.failure}
        onRetry={retry}
        {...{ onShowExample, onUploadNew }}
      />
    );
  }
  return (
    // 분석이 끝나 상태가 바뀌면 화면의 상태를 새 상세로 다시 시작한다
    <ContractResultContent
      key={`${current.detail.id}:${current.detail.status}`}
      detail={current.detail}
      onCheck={checkNow}
      {...{ poll, onReupload, onUploadNew }}
    />
  );
}

/**
 * 진단 연결이 없어 비교를 보여 주지 않는 이유. 처음부터 없는 계약은 A16 만으로
 * "연결한 적 없음"과 "만료·삭제로 풀림"을 구분할 수 없어 함께 설명한다.
 */
export function UnlinkedNotice({ expired }: { expired: boolean }) {
  return expired ? (
    <ContractNotice
      title="진단 연결이 풀려 비교가 사라졌어요"
      description="연결한 진단이 만료되었거나 삭제됐을 수 있어요."
    />
  ) : (
    <ContractNotice
      title="진단에 연결되지 않은 계약이에요"
      description="전후 비교는 진단에 연결한 계약만 보여 줘요. 이전에 연결했다면 진단이 만료되거나 삭제돼 연결이 풀리고 비교 결과도 사라졌어요."
    />
  );
}

/**
 * 불러온 계약의 상태에 따라 안내하거나, 종료 조건을 받아 전후 비교를 보여 준다.
 * 위험 특약은 조건 확인을 마친 계약에 보여 주며 진단 연결이 없어도 보여 준다.
 */
export function ContractResultContent({
  detail,
  poll,
  onCheck,
  onReupload,
  onUploadNew,
}: AnalysisActions & {
  detail: ContractDetail;
  poll: PollState;
  onUploadNew: () => void;
}) {
  const [stage, setStage] = useState<ResultStage | "not_found">(() => resultStage(detail));
  const [application, setApplication] = useState(detail.application);
  const [form, setForm] = useState(() =>
    detail.application ? exitFormFrom(detail.application.exit) : EMPTY_EXIT_FORM,
  );
  const [errors, setErrors] = useState<ExitFormErrors>({});
  const [failure, setFailure] = useState<FailureMessage | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [calculated, setCalculated] = useState(false);
  const diagnosis = useContractDiagnosis(stage === "unlinked" ? null : detail.diagnosis_id);

  const submit = async () => {
    const { body, errors: invalid } = buildApplyRequest(form);
    if (!body) {
      setErrors(invalid);
      return;
    }
    setErrors({});
    setFailure(null);
    setCalculated(false);
    setSubmitting(true);
    try {
      setApplication(await applyContract(detail.id, body));
      setCalculated(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (reason) {
      const next = applyFailure(reason);
      if (next.kind === "message") {
        setFailure(next);
      } else {
        // 계약 상태가 바뀌었으면 지난 비교를 남기지 않는다
        setApplication(null);
        setStage(next.kind);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const reviewLink = (label: string) => (
    <Link href={contractReviewHref(detail.id)} className={CONTRACT_ACTION_CLASS}>
      {label}
    </Link>
  );

  if (stage === "processing" || stage === "failed") {
    return <ContractAnalysisStatus detail={{ ...detail, status: stage }} {...{ poll, onCheck, onReupload }} />;
  }

  return (
    <ContractFrame
      {...RESULT_FRAME}
      title={stage === "unlinked" ? "확인한 계약이에요" : RESULT_FRAME.title}
      description={stage === "not_found" ? undefined : diagnosisHeadline(diagnosis)}
    >
      {isMockMode() && <SampleDataNotice>예시 응답으로 계산한 결과예요. 판단에 쓰지 마세요.</SampleDataNotice>}

      {stage === "not_found" && (
        <ContractNotice title="계약을 찾을 수 없어요" description="삭제됐거나 보관 기간(30일)이 지났을 수 있어요.">
          <ContractAction onClick={onUploadNew}>새로 올리기</ContractAction>
        </ContractNotice>
      )}
      {stage === "needs_review" && (
        <ContractNotice title="조건 확인을 먼저 마쳐 주세요" description="확인한 조건만 손익에 반영해요.">
          {reviewLink("조건 확인하러 가기")}
        </ContractNotice>
      )}
      {stage === "unlinked" && (
        <>
          {/* 불러올 때 연결돼 있었으면 보는 동안 풀린 것이다 */}
          <UnlinkedNotice expired={detail.diagnosis_id !== null} />
          <ContractFindings findings={detail.findings} />
          {reviewLink("확인한 조건 보기")}
        </>
      )}

      {stage === "comparable" && (
        <>
          {calculated && (
            <p
              role="status"
              className="rounded-2xl border border-success-line bg-success-soft px-4 py-3 text-sm font-semibold text-success-700"
            >
              확인한 조건을 반영해 계산했어요.
            </p>
          )}
          {application && <ContractComparison application={application} />}
          <ContractExitForm
            title={application ? "종료 조건 바꿔 다시 계산" : "언제 그만두는 경우를 계산할까요?"}
            form={form}
            errors={errors}
            failure={
              failure && (
                <>
                  <strong className="block">{failure.title}</strong>
                  {failure.description}
                </>
              )
            }
            submitting={submitting}
            submitLabel={application ? "다시 계산하기" : "전후 비교 보기"}
            onChange={(patch) => {
              setForm((previous) => ({ ...previous, ...patch }));
              setErrors({});
              setFailure(null);
            }}
            onSubmit={submit}
          />
          <ContractFindings findings={detail.findings} />
          {reviewLink("조건 다시 확인")}
        </>
      )}

      <p className="text-center text-xs text-ink-500">{detail.notice}</p>
    </ContractFrame>
  );
}
