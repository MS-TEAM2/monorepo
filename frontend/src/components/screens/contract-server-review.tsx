"use client";

import { useState } from "react";

import { SampleDataNotice } from "@/components/feedback/sample-data";
import { notify } from "@/components/feedback/toast";
import {
  ContractAction,
  ContractFrame,
  ContractLoading,
  ContractNotice,
  REVIEW_FRAME,
  type ContractFrameProps,
} from "@/components/screens/contract-frame";
import { ContractDeletedView } from "@/components/screens/contract-delete";
import { ContractPreview } from "@/components/screens/contract-preview";
import { ContractAnalysisStatus, type AnalysisActions } from "@/components/screens/contract-progress";
import { ContractTermsForm } from "@/components/screens/contract-terms-form";
import { useContractDetail } from "@/components/screens/use-contract-detail";
import { useContractDiagnosis } from "@/components/screens/use-contract-diagnosis";
import { updateContractTerms, type ContractDetail } from "@/lib/api/contracts";
import { isMockMode } from "@/lib/api/mock";
import { ANALYSIS_DELETED_FRAME, type ContractDeleted } from "@/lib/contract-delete";
import { saveFailure, type FailureMessage, type LoadFailure } from "@/lib/contract-failure";
import { buildTermsRequest, diagnosisHeadline, fieldsFromTerms } from "@/lib/contract-terms";
import type { ContractField } from "@/lib/mock/startup/types";
import { contractResultHref } from "@/lib/routes";

type ReviewActions = {
  /** 조회를 쓸 수 없을 때 사용자가 고르면 예시 계약서의 조건 확인으로 간다 */
  onShowExample: () => void;
  onUploadNew: () => void;
};

/**
 * S07 올린 계약서의 조건 확인 (A16 조회 → A17 저장).
 * 계약 내용은 이 화면의 상태에만 두고 브라우저 저장소나 분석기록에 남기지 않는다.
 */
export function ContractServerReview({
  contractId,
  files,
  onShowExample,
  onUploadNew,
  onReupload,
}: ReviewActions & {
  onReupload: AnalysisActions["onReupload"];
  /** 주소의 `id` 형식이 틀리면 null */
  contractId: string | null;
  /** 이 브라우저에서 방금 올린 파일. 새로고침하면 비어 있다 */
  files: readonly File[];
}) {
  const [deleted, setDeleted] = useState<ContractDeleted | null>(null);
  // 삭제한 계약은 다시 조회하지 않는다
  const { current, retry, poll, checkNow, holdPolling } = useContractDetail(deleted ? null : contractId);

  if (!contractId) {
    return (
      <ContractFrame {...REVIEW_FRAME}>
        <ContractNotice title="계약을 찾을 수 없어요" description="주소를 다시 확인해 주세요.">
          <ContractAction onClick={onUploadNew}>새로 올리기</ContractAction>
        </ContractNotice>
      </ContractFrame>
    );
  }
  if (deleted) {
    return <ContractDeletedView frame={ANALYSIS_DELETED_FRAME} result={deleted} onUploadNew={onUploadNew} />;
  }
  if (!current) {
    return (
      <ContractFrame {...REVIEW_FRAME}>
        <ContractLoading />
      </ContractFrame>
    );
  }
  if (current.failure) {
    return <ContractLoadView failure={current.failure} onRetry={retry} {...{ onShowExample, onUploadNew }} />;
  }
  const { detail } = current;
  if (detail.status === "processing" || detail.status === "failed") {
    return (
      <ContractAnalysisStatus
        {...{ detail, poll, onReupload }}
        onCheck={checkNow}
        onDeleteBusyChange={holdPolling}
        onDeleted={setDeleted}
      />
    );
  }
  return <ContractServerTerms key={detail.id} detail={detail} files={files} onUploadNew={onUploadNew} />;
}

/** 조회에 실패했을 때. 예시 결과로 자동으로 바꾸지 않는다 */
export function ContractLoadView({
  frame = REVIEW_FRAME,
  failure,
  onRetry,
  onShowExample,
  onUploadNew,
}: ReviewActions & { frame?: ContractFrameProps; failure: LoadFailure; onRetry: () => void }) {
  return (
    <ContractFrame {...frame}>
      {failure.kind === "example" ? (
        <div role="alert" className="space-y-2">
          <SampleDataNotice>
            지금은 계약을 불러올 수 없어요. 아래 버튼을 누르면 올린 계약서와 상관없는 예시 결과를 보여 드려요.
          </SampleDataNotice>
          <ContractAction onClick={onShowExample}>예시 결과 보기</ContractAction>
          <ContractAction onClick={onRetry}>다시 불러오기</ContractAction>
        </div>
      ) : (
        <ContractNotice title={failure.title} description={failure.description}>
          {failure.retry && <ContractAction onClick={onRetry}>다시 불러오기</ContractAction>}
        </ContractNotice>
      )}
      <ContractAction onClick={onUploadNew}>새로 올리기</ContractAction>
    </ContractFrame>
  );
}

/** 불러온 계약의 조건을 확인하고 저장한다. 저장한 확인값이 있어야 반영 결과(S08)로 갈 수 있다 */
export function ContractServerTerms({
  detail,
  files,
  onUploadNew,
}: {
  detail: ContractDetail;
  files: readonly File[];
  onUploadNew: () => void;
}) {
  // 직접 입력한 계약은 읽어 온 값이 아니라 원문 근거·신뢰도·원문 미리보기가 없다
  const manual = detail.source === "manual";
  const [fields, setFields] = useState(() =>
    fieldsFromTerms(detail.terms).map((field) => (manual ? { ...field, needsInput: false } : field)),
  );
  const [status, setStatus] = useState(detail.status);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  /** 저장하지 않고 고친 값이 있으면 반영 결과로 보내지 않는다 */
  const [edited, setEdited] = useState(false);
  const [error, setError] = useState<FailureMessage | string | null>(null);
  const diagnosis = useContractDiagnosis(detail.diagnosis_id);

  /** 폼이 검사와 확인 팝업을 마친 조건을 넘긴다. 값이 있는 항목은 모두 확인한 것으로 저장한다 */
  const save = async (confirmed: ContractField[]) => {
    const { body } = buildTermsRequest(confirmed);
    if (!body) return;
    setFields(confirmed);
    setSaving(true);
    setError(null);
    try {
      // 화면의 칸은 그대로 둔다. 응답으로 다시 그리면 비워 둔 칸의 추출값이 되살아나 저장한 것처럼 보인다
      const updated = await updateContractTerms(detail.id, body);
      setStatus(updated.status);
      setSaved(true);
      setEdited(false);
      notify.success("조건 확인을 저장했어요");
    } catch (reason) {
      const failure = saveFailure(reason);
      setError(failure);
      notify.error(failure.title, { description: failure.description });
    } finally {
      setSaving(false);
    }
  };

  return (
    <ContractFrame {...REVIEW_FRAME} description={diagnosisHeadline(diagnosis)}>
      {isMockMode() && <SampleDataNotice>예시 응답으로 그린 계약이에요. 판단에 쓰지 마세요.</SampleDataNotice>}
      {!manual && <ContractPreview source="server" files={files} />}
      <section className="space-y-5 rounded-3xl border border-border bg-card p-5 shadow-sm">
        {status === "confirmed" && !saved && (
          <p className="rounded-2xl bg-secondary px-4 py-3 text-sm text-ink-600">
            확인을 마친 계약이에요. 다시 저장하면 이전에 계산한 손익 반영 결과는 지워져요.
          </p>
        )}
        <ContractTermsForm
          manual={manual}
          fields={fields}
          onChange={(update) => {
            setFields(update);
            setError(null);
            setSaved(false);
            setEdited(true);
          }}
          error={
            typeof error === "string" || error === null ? (
              error
            ) : (
              <>
                <strong className="block">{error.title}</strong>
                {error.description}
              </>
            )
          }
          submitLabel="확인한 조건 저장하기"
          submitting={saving}
          onSubmit={(confirmed) => void save(confirmed)}
          confirmSave={{ resaving: status === "confirmed" }}
          // 저장을 마쳤고 그 뒤 고친 값이 없으면 반영 결과(A18)가 다음 할 일이다
          doneAction={
            status === "confirmed" && !edited
              ? {
                  href: contractResultHref(detail.id),
                  label:
                    detail.diagnosis_id === null
                      ? manual
                        ? "확인한 조건 보기"
                        : "위험 특약 보기"
                      : "계약 반영 결과 보기",
                }
              : undefined
          }
          backLabel="새로 올리기"
          onBack={onUploadNew}
        />
      </section>
      <p className="text-center text-xs text-ink-500">{detail.notice}</p>
    </ContractFrame>
  );
}
