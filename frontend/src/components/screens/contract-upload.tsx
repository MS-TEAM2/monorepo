"use client";

import { Camera, Upload, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ChangeEvent, type ReactNode } from "react";

import { SampleDataBadge, SampleDataNotice } from "@/components/feedback/sample-data";
import { MascotTip } from "@/components/mascot";
import { CheckCircle } from "@/components/screens/check-circle";
import { ProcessingContractNotice } from "@/components/screens/contract-record-list";
import { createContract } from "@/lib/api/contracts";
import { getDiagnosis, type DiagnosisDetail } from "@/lib/api/diagnoses";
import { ApiError } from "@/lib/api/errors";
import { isDiagnosisMockMode } from "@/lib/api/mock";
import { categoryLabel } from "@/lib/categories";
import {
  CONTRACT_CONSENT_REFUSAL,
  CONTRACT_CONSENT_VERSION,
  CONTRACT_CONSENTS,
  type ContractConsent,
} from "@/lib/contract-consent";
import {
  ACCEPTED_TYPES,
  addContractFiles,
  buildContractForm,
  CAMERA_TYPES,
  canSubmitContract,
  formatFileSize,
  linkableDiagnosisId,
  uploadFailure,
  type ContractDraft,
  type DiagnosisLinkStatus,
  type UploadFailure,
} from "@/lib/contract-upload";
import { formatMan } from "@/lib/mock/startup/calc";
import { contractReviewHref } from "@/lib/routes";
import { cn } from "@/lib/utils";

type LoadedDiagnosis = {
  id: string;
  status: "ready" | "not_found" | "error";
  detail: DiagnosisDetail | null;
};

/** S06 계약서 올리기: 개인정보 처리 동의 → 파일 선택·촬영 → A15 */
export function ContractUpload({
  diagnosisId,
  onShowExample,
  onAccepted,
  onLinkChange,
}: {
  /** 진단 결과에서 왔으면 `?diagnosis=` 값. 없으면 연결 없이 올린다 */
  diagnosisId: string | null;
  /** 미리 만들어 둔 예시 계약서의 조건 확인 단계로 간다 */
  onShowExample: (draft: ContractDraft) => void;
  /** A15 가 접수했을 때 */
  onAccepted?: (draft: ContractDraft) => void;
  /** 연결하려는 진단이 바뀔 때. 진단을 찾을 수 없거나 연결을 해제하면 null */
  onLinkChange?: (diagnosisId: string | null) => void;
}) {
  const [consents, setConsents] = useState<boolean[]>(() => CONTRACT_CONSENTS.map(() => false));
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<UploadFailure | null>(null);
  const [acceptedId, setAcceptedId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<LoadedDiagnosis | null>(null);
  const [unlinkedId, setUnlinkedId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const linkId = diagnosisId && diagnosisId !== unlinkedId ? diagnosisId : null;
  const current = linkId && loaded?.id === linkId ? loaded : null;
  const link: DiagnosisLinkStatus = linkId ? (current?.status ?? "loading") : "none";
  const linkableId = linkableDiagnosisId(linkId, link);

  useEffect(() => {
    onLinkChange?.(linkableId);
  }, [linkableId, onLinkChange]);

  useEffect(() => {
    if (!linkId) return;
    let ignore = false;
    getDiagnosis(linkId).then(
      (detail) => {
        if (!ignore) setLoaded({ id: linkId, status: "ready", detail });
      },
      (error: unknown) => {
        if (ignore) return;
        const missing = error instanceof ApiError && (error.status === 404 || error.status === 422);
        setLoaded({ id: linkId, status: missing ? "not_found" : "error", detail: null });
      },
    );
    return () => {
      ignore = true;
    };
  }, [linkId, attempt]);

  const allConsented = consents.every(Boolean);
  const canPick = allConsented && !submitting;
  const canSubmit = canSubmitContract({ consents, fileCount: files.length, link, submitting });

  const changeConsents = (next: boolean[]) => {
    setConsents(next);
    setFailure(null);
  };

  const changeFiles = (next: File[], error = "") => {
    setFiles(next);
    setFileError(error);
    setFailure(null);
    setAcceptedId(null);
  };

  const showExample = () => onShowExample({ files, diagnosisId: linkableId, contractId: null });

  const pickFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    // 같은 파일을 지웠다가 다시 고를 수 있게 비운다
    event.target.value = "";
    if (picked.length === 0) return;
    const result = addContractFiles(files, picked);
    changeFiles(result.files, result.error ?? "");
  };

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setFailure(null);
    try {
      const { id } = await createContract(
        buildContractForm(files, { consentVersion: CONTRACT_CONSENT_VERSION, diagnosisId: linkId }),
      );
      onAccepted?.({ files, diagnosisId: linkId, contractId: id });
      setFiles([]);
      setAcceptedId(id);
    } catch (error) {
      const next = uploadFailure(error, { linked: linkId !== null });
      if (next.kind === "diagnosis_not_found" && linkId) {
        setLoaded({ id: linkId, status: "not_found", detail: null });
      } else {
        setFailure(next);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <DiagnosisTarget
        status={link}
        diagnosis={current?.detail ?? null}
        sample={isDiagnosisMockMode()}
        onRetry={() => {
          setLoaded(null);
          setAttempt((count) => count + 1);
        }}
        onUnlink={() => setUnlinkedId(linkId)}
      />

      <MascotTip>
        원본·글자 인식 보관분과 검토 결과는 보관 기간이 달라요. 아래 내용에 동의해야 올릴 수 있어요.
      </MascotTip>

      <ContractConsentList checked={consents} disabled={submitting} onChange={changeConsents} />

      <div className="space-y-2">
        <div className="grid gap-2 sm:grid-cols-2">
          <FilePicker
            icon={<Upload className="size-7" aria-hidden="true" />}
            label="사진이나 PDF 고르기"
            accept={ACCEPTED_TYPES}
            multiple
            disabled={!canPick}
            onChange={pickFiles}
          />
          <FilePicker
            icon={<Camera className="size-7" aria-hidden="true" />}
            label="카메라로 찍기"
            accept={CAMERA_TYPES}
            capture
            disabled={!canPick}
            onChange={pickFiles}
          />
        </div>
        <p className="text-right text-xs text-ink-500">
          {allConsented ? "여러 장은 고른 순서가 쪽 순서예요." : "위 내용에 모두 동의하면 고를 수 있어요."}
          <br />
          JPG·PNG·PDF · 파일당 10MB · 합계 20MB · 최대 10쪽
        </p>
      </div>

      {fileError && <ErrorMessage>{fileError}</ErrorMessage>}

      {files.length > 0 && (
        <ol aria-label="올릴 파일" className="space-y-2">
          {files.map((file, index) => (
            <li
              key={`${index}-${file.name}`}
              className="flex items-center gap-3 rounded-2xl border border-border py-1.5 pr-1.5 pl-3.5"
            >
              <span className="shrink-0 text-sm font-bold text-primary tabular-nums">{index + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-foreground">{file.name}</span>
                <span className="block text-xs text-ink-500">{formatFileSize(file.size)}</span>
              </span>
              <button
                type="button"
                disabled={submitting}
                aria-label={`${file.name} 빼기`}
                onClick={() => changeFiles(files.filter((_, i) => i !== index))}
                className="flex size-11 shrink-0 items-center justify-center rounded-xl text-ink-500 hover:bg-muted"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      )}

      {failure?.kind === "message" && (
        <ErrorMessage>
          <strong className="block">{failure.title}</strong>
          {failure.description}
        </ErrorMessage>
      )}
      {failure?.kind === "processing" && <ProcessingContractNotice />}
      {failure?.kind === "example" && <ExampleOffer onShowExample={showExample} />}
      {acceptedId && (
        <div role="status" className="space-y-2 rounded-2xl border border-success-line bg-success-soft p-4">
          <p className="text-sm font-semibold text-success-700">
            계약서를 접수했어요. 분석이 끝나면 조건을 확인할 수 있어요.
          </p>
          <Link
            href={contractReviewHref(acceptedId)}
            className="flex min-h-11 items-center justify-center rounded-xl border border-input bg-card text-sm font-bold text-ink-700"
          >
            분석 상태 확인하기
          </Link>
        </div>
      )}

      <button
        type="button"
        disabled={!canSubmit}
        onClick={submit}
        className="min-h-12 w-full rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-muted disabled:text-ink-300"
      >
        {submitting ? "올리는 중이에요…" : "계약서 올리기"}
      </button>

      <button
        type="button"
        disabled={submitting}
        onClick={showExample}
        className="min-h-12 w-full rounded-2xl border border-input bg-card font-bold text-ink-700 transition-colors hover:border-brand-light hover:text-brand disabled:cursor-not-allowed disabled:text-ink-300"
      >
        계약서가 없어요 · 예시 계약서로 해 보기
      </button>
    </div>
  );
}

/** 계약서 개인정보 처리 동의 항목. 자세한 내용은 펼쳐 본다 */
export function ContractConsentList({
  checked,
  disabled = false,
  onChange,
}: {
  checked: readonly boolean[];
  disabled?: boolean;
  onChange: (next: boolean[]) => void;
}) {
  const all = checked.every(Boolean);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-extrabold text-foreground">계약서 개인정보 처리 동의</h2>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(CONTRACT_CONSENTS.map(() => !all))}
          className="min-h-11 px-1 text-sm font-bold text-primary hover:underline"
        >
          {all ? "모두 해제" : "모두 동의"}
        </button>
      </div>
      {CONTRACT_CONSENTS.map((consent, index) => (
        <ConsentRow
          key={consent.id}
          consent={consent}
          checked={checked[index] ?? false}
          disabled={disabled}
          onChange={(value) => onChange(CONTRACT_CONSENTS.map((_, i) => (i === index ? value : (checked[i] ?? false))))}
        />
      ))}
      <p className="text-sm leading-relaxed text-ink-600">{CONTRACT_CONSENT_REFUSAL}</p>
      <p className="text-right text-xs text-ink-400">
        로그인 때 받은 이용약관 동의와는 따로 받아요.
        <br />
        초안 · 법률 검토 전 · 버전 {CONTRACT_CONSENT_VERSION}
      </p>
    </div>
  );
}

function ConsentRow({
  consent,
  checked,
  disabled,
  onChange,
}: {
  consent: ContractConsent;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border transition-colors",
        checked ? "border-brand-light bg-primary-soft" : "border-border bg-card",
      )}
    >
      <label className="flex cursor-pointer items-start gap-3 rounded-2xl p-3.5 pb-1 select-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="sr-only"
        />
        <CheckCircle checked={checked} />
        <span className="min-w-0">
          <span className="block text-sm font-bold text-foreground">(필수) {consent.title}</span>
          <span className="mt-0.5 block text-sm leading-relaxed text-ink-500">{consent.summary}</span>
        </span>
      </label>
      <details className="px-3.5 pb-1 pl-[3.25rem]">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold text-primary">
          자세히 보기
        </summary>
        <dl className="space-y-2 pb-3 text-sm">
          {consent.details.map((detail) => (
            <div key={detail.label}>
              <dt className="text-xs font-bold text-ink-500">{detail.label}</dt>
              <dd className="leading-relaxed text-foreground">{detail.text}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}

/** 진단 결과에서 왔을 때 연결할 진단 (주소·업종·입력 월세) */
export function DiagnosisTarget({
  status,
  diagnosis,
  sample,
  onRetry,
  onUnlink,
}: {
  status: DiagnosisLinkStatus;
  diagnosis: DiagnosisDetail | null;
  sample: boolean;
  onRetry: () => void;
  onUnlink: () => void;
}) {
  if (status === "none") return null;
  if (status === "loading") {
    return (
      <p role="status" className="rounded-2xl bg-secondary px-4 py-3 text-sm text-ink-500">
        연결할 진단을 불러오는 중이에요…
      </p>
    );
  }
  if (status === "ready" && diagnosis) {
    return (
      <section aria-label="연결할 진단" className="space-y-1 rounded-2xl border border-brand-200 bg-primary-soft p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold text-primary">이 진단에 연결해요</h2>
          {sample && <SampleDataBadge />}
        </div>
        <p className="font-extrabold text-foreground">{diagnosis.address}</p>
        <p className="text-sm text-ink-600">
          {categoryLabel(diagnosis.category_id)} · 입력 월세 {formatMan(diagnosis.costs.monthly_rent)} (부가세{" "}
          {diagnosis.costs.rent_vat_included ? "포함" : "별도"})
        </p>
      </section>
    );
  }
  return (
    <div role="alert" className="space-y-2 rounded-2xl border border-warning-line bg-warning-soft p-4">
      <p className="text-sm font-bold text-warning-700">
        {status === "not_found"
          ? "연결할 진단을 찾을 수 없어요. 삭제됐거나 보관 기간이 지났을 수 있어요."
          : "연결할 진단을 불러오지 못했어요."}
      </p>
      <div className="flex flex-wrap gap-2">
        {status === "error" && (
          <button
            type="button"
            onClick={onRetry}
            className="min-h-11 rounded-xl border border-input bg-card px-4 text-sm font-bold text-ink-700"
          >
            다시 불러오기
          </button>
        )}
        <button
          type="button"
          onClick={onUnlink}
          className="min-h-11 rounded-xl border border-input bg-card px-4 text-sm font-bold text-ink-700"
        >
          연결 없이 올리기
        </button>
      </div>
    </div>
  );
}

/** 분석을 쓸 수 없을 때. 자동으로 넘어가지 않고 사용자가 눌러야 예시 결과를 본다 */
export function ExampleOffer({ onShowExample }: { onShowExample: () => void }) {
  return (
    <div role="alert" className="space-y-2">
      <SampleDataNotice>
        올린 파일은 분석되지 않았어요. 지금은 계약서 분석을 쓸 수 없어요. 아래 버튼을 누르면 미리 만들어 둔 예시 결과를
        보여 드려요.
      </SampleDataNotice>
      <button
        type="button"
        onClick={onShowExample}
        className="min-h-12 w-full rounded-2xl border border-brand-light bg-primary-soft font-extrabold text-primary"
      >
        예시 결과 보기
      </button>
    </div>
  );
}

function FilePicker({
  icon,
  label,
  accept,
  multiple = false,
  capture = false,
  disabled,
  onChange,
}: {
  icon: ReactNode;
  label: string;
  accept: readonly string[];
  multiple?: boolean;
  capture?: boolean;
  disabled: boolean;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <label
      className={cn(
        "flex flex-col items-center gap-1.5 rounded-2xl border-2 border-dashed p-5 text-center transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
        disabled
          ? "cursor-not-allowed border-line-strong bg-muted text-ink-300"
          : "cursor-pointer border-brand-light bg-primary-soft text-brand hover:bg-brand-100",
      )}
    >
      {icon}
      <span className={cn("font-extrabold", disabled ? "text-ink-400" : "text-foreground")}>{label}</span>
      <input
        type="file"
        accept={accept.join(",")}
        multiple={multiple}
        capture={capture ? "environment" : undefined}
        disabled={disabled}
        onChange={onChange}
        className="sr-only"
      />
    </label>
  );
}

function ErrorMessage({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-2xl border border-destructive-line bg-destructive-soft px-4 py-3 text-sm font-semibold text-destructive-700"
    >
      {children}
    </p>
  );
}
