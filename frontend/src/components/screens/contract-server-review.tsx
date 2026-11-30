"use client";

import { useEffect, useState, type ReactNode } from "react";

import { SampleDataNotice } from "@/components/feedback/sample-data";
import { ContractPreview } from "@/components/screens/contract-preview";
import { CONTRACT_STAGE_LABELS, ContractTermsForm } from "@/components/screens/contract-terms-form";
import { PageIntro } from "@/components/screens/page-intro";
import { StepProgress } from "@/components/screens/step-progress";
import { useContractDiagnosis } from "@/components/screens/use-contract-diagnosis";
import { getContract, updateContractTerms, type ContractDetail } from "@/lib/api/contracts";
import { isMockMode } from "@/lib/api/mock";
import { loadFailure, saveFailure, type FailureMessage, type LoadFailure } from "@/lib/contract-failure";
import { buildTermsRequest, diagnosisHeadline, fieldsFromTerms } from "@/lib/contract-terms";

type Loaded = { attempt: number } & (
  { detail: ContractDetail; failure: null } | { detail: null; failure: LoadFailure }
);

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
}: ReviewActions & {
  /** 주소의 `id` 형식이 틀리면 null */
  contractId: string | null;
  /** 이 브라우저에서 방금 올린 파일. 새로고침하면 비어 있다 */
  files: readonly File[];
}) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!contractId) return;
    const controller = new AbortController();
    getContract(contractId, controller.signal).then(
      (detail) => {
        if (!controller.signal.aborted) setLoaded({ attempt, detail, failure: null });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setLoaded({ attempt, detail: null, failure: loadFailure(error) });
      },
    );
    return () => controller.abort();
  }, [contractId, attempt]);

  const current = loaded?.attempt === attempt ? loaded : null;
  const retry = () => setAttempt((count) => count + 1);

  if (!contractId) {
    return (
      <Frame>
        <Notice title="계약을 찾을 수 없어요" description="주소를 다시 확인해 주세요.">
          <ActionButton onClick={onUploadNew}>새로 올리기</ActionButton>
        </Notice>
      </Frame>
    );
  }
  if (!current) {
    return (
      <Frame>
        <p role="status" className="rounded-2xl bg-secondary px-4 py-3 text-sm text-ink-500">
          계약을 불러오는 중이에요…
        </p>
      </Frame>
    );
  }
  if (current.failure) {
    return <ContractLoadView failure={current.failure} onRetry={retry} {...{ onShowExample, onUploadNew }} />;
  }
  const { detail } = current;
  if (detail.status === "processing") {
    return (
      <Frame>
        <Notice title="아직 분석 중이에요" description="잠시 후 다시 확인해 주세요.">
          <ActionButton onClick={retry}>다시 확인</ActionButton>
        </Notice>
      </Frame>
    );
  }
  if (detail.status === "failed") {
    return (
      <Frame>
        <Notice title="분석에 실패했어요" description="계약서를 다시 올려 주세요.">
          <ActionButton onClick={onUploadNew}>새로 올리기</ActionButton>
        </Notice>
      </Frame>
    );
  }
  return <ContractServerTerms key={detail.id} detail={detail} files={files} onUploadNew={onUploadNew} />;
}

/** 조회에 실패했을 때. 예시 결과로 자동으로 바꾸지 않는다 */
export function ContractLoadView({
  failure,
  onRetry,
  onShowExample,
  onUploadNew,
}: ReviewActions & { failure: LoadFailure; onRetry: () => void }) {
  return (
    <Frame>
      {failure.kind === "example" ? (
        <div role="alert" className="space-y-2">
          <SampleDataNotice>
            지금은 계약을 불러올 수 없어요. 아래 버튼을 누르면 올린 계약서와 상관없는 예시 결과를 보여 드려요.
          </SampleDataNotice>
          <ActionButton onClick={onShowExample}>예시 결과 보기</ActionButton>
          <ActionButton onClick={onRetry}>다시 불러오기</ActionButton>
        </div>
      ) : (
        <Notice title={failure.title} description={failure.description}>
          {failure.retry && <ActionButton onClick={onRetry}>다시 불러오기</ActionButton>}
        </Notice>
      )}
      <ActionButton onClick={onUploadNew}>새로 올리기</ActionButton>
    </Frame>
  );
}

function ContractServerTerms({
  detail,
  files,
  onUploadNew,
}: {
  detail: ContractDetail;
  files: readonly File[];
  onUploadNew: () => void;
}) {
  const [fields, setFields] = useState(() => fieldsFromTerms(detail.terms));
  const [status, setStatus] = useState(detail.status);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<FailureMessage | string | null>(null);
  const diagnosis = useContractDiagnosis(detail.diagnosis_id);

  const save = async () => {
    const { body, error: invalid } = buildTermsRequest(fields);
    if (!body) {
      setError(invalid);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // 화면의 칸은 그대로 둔다. 응답으로 다시 그리면 체크하지 않고 적어 둔 값이 사라진다
      const updated = await updateContractTerms(detail.id, body);
      setStatus(updated.status);
      setSaved(true);
    } catch (reason) {
      setError(saveFailure(reason));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Frame description={diagnosisHeadline(diagnosis)}>
      {isMockMode() && <SampleDataNotice>예시 응답으로 그린 계약이에요. 판단에 쓰지 마세요.</SampleDataNotice>}
      <ContractPreview source="server" files={files} />
      <section className="space-y-5 rounded-3xl border border-border bg-card p-5 shadow-sm">
        {status === "confirmed" && !saved && (
          <p className="rounded-2xl bg-secondary px-4 py-3 text-sm text-ink-600">
            확인을 마친 계약이에요. 다시 저장하면 이전에 계산한 손익 반영 결과는 지워져요.
          </p>
        )}
        <ContractTermsForm
          fields={fields}
          onChange={(update) => {
            setFields(update);
            setError(null);
            setSaved(false);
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
          onSubmit={save}
          backLabel="새로 올리기"
          onBack={onUploadNew}
        />
        {saved && (
          <p
            role="status"
            className="rounded-2xl border border-success-line bg-success-soft px-4 py-3 text-sm font-semibold text-success-700"
          >
            조건 확인을 저장했어요. 올린 계약서의 위험 특약과 손익 반영 화면은 준비 중이에요.
          </p>
        )}
      </section>
      <p className="text-center text-xs text-ink-500">{detail.notice}</p>
    </Frame>
  );
}

function Frame({ description, children }: { description?: string; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PageIntro eyebrow="계약서 검토" title="계약 조건을 확인해 주세요" description={description} />
      <StepProgress labels={CONTRACT_STAGE_LABELS} step={1} />
      {children}
    </div>
  );
}

function Notice({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
  return (
    <div role="alert" className="space-y-2 rounded-2xl border border-warning-line bg-warning-soft p-4">
      <p className="text-sm font-bold text-warning-700">{title}</p>
      <p className="text-sm text-ink-600">{description}</p>
      {children}
    </div>
  );
}

function ActionButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-11 w-full rounded-xl border border-input bg-card px-4 text-sm font-bold text-ink-700"
    >
      {children}
    </button>
  );
}
