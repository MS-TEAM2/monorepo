"use client";

import { Check, Unlink } from "lucide-react";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import { Celebration } from "@/components/feedback/celebration";
import { alertAt, notify } from "@/components/feedback/toast";
import { SampleDataNotice } from "@/components/feedback/sample-data";
import { ContractComparison } from "@/components/screens/contract-comparison";
import { ContractDeleteButton, ContractDeletedView } from "@/components/screens/contract-delete";
import { useFromRecords } from "@/components/screens/use-from-records";
import { ContractDiagnosisPicker, type LinkAttempt } from "@/components/screens/contract-diagnosis-picker";
import { ContractExitForm } from "@/components/screens/contract-exit-form";
import {
  CONTRACT_ACTION_CLASS,
  ContractAction,
  ContractFrame,
  ContractLoading,
  ContractNotice,
  type ContractFrameProps,
} from "@/components/screens/contract-frame";
import { ContractFindings, ManualContractNotice } from "@/components/screens/contract-findings";
import { ContractJudgmentsSection } from "@/components/screens/contract-judgments";
import { ContractAnalysisStatus, type AnalysisActions } from "@/components/screens/contract-progress";
import { ContractLoadView } from "@/components/screens/contract-server-review";
import { useContractDetail } from "@/components/screens/use-contract-detail";
import { useContractDiagnosis } from "@/components/screens/use-contract-diagnosis";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogIcon,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  applyContract,
  getContract,
  linkContractDiagnosis,
  type ContractDetail,
  type ContractDiagnosisLinkRequest,
} from "@/lib/api/contracts";
import { isMockMode } from "@/lib/api/mock";
import {
  buildApplyRequest,
  confirmedTermRows,
  EMPTY_EXIT_FORM,
  exitFormFrom,
  resultStage,
  type ExitFormErrors,
  type ResultStage,
} from "@/lib/contract-apply";
import { ANALYSIS_DELETED_FRAME, isUnanalyzed, type ContractDeleted } from "@/lib/contract-delete";
import { applyFailure, linkFailure, type FailureMessage } from "@/lib/contract-failure";
import { usesSampleCostsForLiveDiagnosis } from "@/lib/contract-link";
import type { PollState } from "@/lib/contract-progress";
import { clearContractCelebration, hasContractCelebration } from "@/lib/contract-celebration";
import { diagnosisHeadline } from "@/lib/contract-terms";
import { contractReviewHref } from "@/lib/routes";
import { cn } from "@/lib/utils";

const RESULT_FRAME: ContractFrameProps = { title: "계약 조건을 반영한 손익", step: 2 };

const DIAGNOSIS_GONE: FailureMessage = {
  title: "고른 진단을 연결할 수 없어요",
  description: "만료되었거나 삭제된 진단이에요. 목록을 다시 불러왔어요.",
};

type ResultActions = {
  /** 조회를 쓸 수 없을 때 사용자가 고르면 예시 계약서의 조건 확인으로 간다 */
  onShowExample: () => void;
  onUploadNew: () => void;
  /** 연결할 진단이 없을 때 진단 입력(S04)으로 간다 */
  onStartDiagnosis: () => void;
};

/**
 * S08 올린 계약서의 반영 결과 (A16 조회 → A33 진단 연결 → A18 반영, A19 삭제).
 * 계약 내용은 이 화면의 상태에만 두고 브라우저 저장소나 분석기록에 남기지 않는다.
 */
export function ContractServerResult({
  contractId,
  onShowExample,
  onUploadNew,
  onReupload,
  onStartDiagnosis,
}: ResultActions & {
  onReupload: AnalysisActions["onReupload"];
  /** 주소의 `id` 형식이 틀리면 null */
  contractId: string | null;
}) {
  const [deleted, setDeleted] = useState<{ result: ContractDeleted; unanalyzed: boolean } | null>(null);
  // 삭제한 계약은 다시 조회하지 않는다
  const { current, retry, poll, checkNow, holdPolling } = useContractDetail(deleted ? null : contractId);

  if (!contractId) {
    return (
      <ContractFrame {...RESULT_FRAME}>
        <ContractNotice title="계약을 찾을 수 없어요" description="주소를 다시 확인해 주세요.">
          <ContractAction onClick={onUploadNew}>새로 올리기</ContractAction>
        </ContractNotice>
      </ContractFrame>
    );
  }
  if (deleted) {
    const frame = deleted.unanalyzed ? ANALYSIS_DELETED_FRAME : RESULT_FRAME;
    return <ContractDeletedView frame={frame} result={deleted.result} onUploadNew={onUploadNew} />;
  }
  if (!current) {
    return (
      <ContractFrame {...RESULT_FRAME}>
        <ContractLoading />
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
      onReload={retry}
      onDeleteBusyChange={holdPolling}
      onDeleted={(result) => setDeleted({ result, unanalyzed: isUnanalyzed(current.detail.status) })}
      {...{ poll, onReupload, onUploadNew, onStartDiagnosis }}
    />
  );
}

/** 비교를 보여 주지 않는 까닭: 불러올 때부터 연결 없음, 사용자가 해제, 보는 동안 풀림 */
export type UnlinkedReason = "never" | "released" | "expired";

// 연결은 필수가 아니다. 경고가 아니라 연결하면 무엇을 볼 수 있는지 알려 주는 초대로 보여 준다 (SCRUM-383).
// 불러올 때부터 연결이 없는 계약은 A16 만으로 "연결한 적 없음"과 "만료·삭제로 풀림"을 구분할 수 없어 함께 설명한다
const UNLINKED_COPY: Record<UnlinkedReason, { title: string; description: string }> = {
  never: {
    title: "내 창업진단 내역과 연결해 보세요",
    description:
      "연결하면 이 계약서의 조건을 내 진단과 나란히 놓고 볼 수 있어요. 이전에 연결했다면 진단이 만료되거나 삭제돼 연결이 풀렸을 수 있어요.",
  },
  released: {
    title: "진단 연결을 풀었어요",
    description: "전후 비교는 지워졌어요. 원하면 진단을 골라 다시 연결할 수 있어요.",
  },
  expired: {
    title: "진단 연결이 풀려 비교가 사라졌어요",
    description: "연결한 진단이 만료되었거나 삭제됐을 수 있어요. 원하면 다른 진단을 골라 다시 연결할 수 있어요.",
  },
};

/** 진단에 연결하면 볼 수 있는 것 (ContractComparison 이 보여 주는 내용과 같다) */
const LINK_BENEFITS = [
  "내 진단에 넣은 월세·보증금과 계약서 조건이 어디서 다른지",
  "계약서 조건을 반영하면 손익이 전후로 얼마나 달라지는지",
  "중간에 그만두는 경우 남는 부담이 얼마인지",
] as const;

export function UnlinkedNotice({ reason, children }: { reason: UnlinkedReason; children?: ReactNode }) {
  const { title, description } = UNLINKED_COPY[reason];
  return (
    <section
      aria-labelledby="unlinked-title"
      className="space-y-3 rounded-3xl border border-primary/30 bg-primary-soft p-4"
    >
      <div className="space-y-1">
        <h2 id="unlinked-title" className="text-sm font-extrabold text-foreground">
          {title}
        </h2>
        <p className="text-sm text-ink-600">{description}</p>
      </div>
      <ul className="space-y-1.5 text-sm text-ink-700">
        {LINK_BENEFITS.map((benefit) => (
          <li key={benefit} className="flex gap-2">
            <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
            {benefit}
          </li>
        ))}
      </ul>
      {children}
      <p className="text-center text-xs text-ink-500">나중에 해도 돼요. 연결하지 않아도 위험 조항은 볼 수 있어요.</p>
    </section>
  );
}

/** 연결 전에도 보여 주는 확인한 조건 */
function ConfirmedTerms({ terms }: { terms: ContractDetail["terms"] }) {
  const rows = confirmedTermRows(terms);
  if (rows.length === 0) return null;
  return (
    <section className="space-y-2 rounded-3xl border border-border bg-card p-5 shadow-sm">
      <h2 className="font-extrabold text-foreground">확인한 조건</h2>
      <dl className="divide-y divide-border">
        {rows.map((row) => (
          <div key={row.key} className="flex items-start justify-between gap-3 py-2.5 text-sm">
            <dt className="shrink-0 font-bold text-foreground">{row.label}</dt>
            <dd className="min-w-0 text-right break-words text-ink-600 tabular-nums">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * 불러온 계약의 상태에 따라 안내하거나, 종료 조건을 받아 전후 비교를 보여 준다.
 * 위험 조항은 조건 확인을 마친 계약에 보여 주며 진단 연결이 없어도 보여 준다.
 * 진단을 연결·변경·해제하면(A33) 지난 비교는 지우고 종료 조건 입력은 그대로 둔다.
 */
export function ContractResultContent({
  detail,
  poll,
  onCheck,
  onReload,
  onReupload,
  onUploadNew,
  onStartDiagnosis,
  onDeleteBusyChange,
  onDeleted,
}: AnalysisActions & {
  detail: ContractDetail;
  poll: PollState;
  /** 계약 상태가 바뀌었을 때 처음부터 다시 조회한다 */
  onReload: () => void;
  onUploadNew: () => void;
  onStartDiagnosis: () => void;
}) {
  const [stage, setStage] = useState<ResultStage | "not_found">(() => resultStage(detail));
  const [application, setApplication] = useState(detail.application);
  // 조항을 직접 더하거나 지우면 응답(A16)의 판정으로 바꾼다 (SCRUM-381)
  const [judgments, setJudgments] = useState(detail.judgments);
  const [form, setForm] = useState(() =>
    detail.application ? exitFormFrom(detail.application.exit) : EMPTY_EXIT_FORM,
  );
  const [errors, setErrors] = useState<ExitFormErrors>({});
  const [failure, setFailure] = useState<FailureMessage | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [calculated, setCalculated] = useState(false);
  /**
   * 계약서 검토를 끝냈다는 축하(체크리스트 완료와 같은 화면). 조건 확인(S07)에서 처음 저장하고 넘어왔을 때 한 번만 띄운다.
   * 진단 연결 여부와 상관없이 모두가 거치는 마지막 단계라서다 (SCRUM-372)
   */
  const [celebrating, setCelebrating] = useState(() => hasContractCelebration(detail.id));
  const closeCelebration = useCallback(() => setCelebrating(false), []);
  useEffect(() => {
    if (celebrating) clearContractCelebration();
  }, [celebrating]);
  const [diagnosisId, setDiagnosisId] = useState(detail.diagnosis_id);
  const [unlinkedReason, setUnlinkedReason] = useState<UnlinkedReason>("never");
  /** 연결이 바뀌어 지난 비교를 지웠다. 다시 계산해야 한다 */
  const [cleared, setCleared] = useState(false);
  const [linkNotice, setLinkNotice] = useState<string | null>(null);
  const [unlinkFailure, setUnlinkFailure] = useState<FailureMessage | null>(null);
  const [linking, setLinking] = useState(false);
  const [picking, setPicking] = useState(false);
  const [confirmingUnlink, setConfirmingUnlink] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const fromRecords = useFromRecords();
  const diagnosis = useContractDiagnosis(stage === "unlinked" ? null : diagnosisId);

  /** 서버의 연결 상태를 화면에 반영한다. 연결이 그대로면 아무것도 바꾸지 않는다 */
  const showLink = (updated: ContractDetail, unlinkedBy: UnlinkedReason) => {
    if (updated.diagnosis_id === diagnosisId) return;
    const recalculate = cleared || (application !== null && updated.application === null);
    setDiagnosisId(updated.diagnosis_id);
    setApplication(updated.application);
    setStage(resultStage(updated));
    setUnlinkedReason(unlinkedBy);
    setCleared(recalculate);
    setCalculated(false);
    setFailure(null);
    setErrors({});
    setUnlinkFailure(null);
    const done = diagnosisId === null ? "진단을 연결했어요." : "연결한 진단을 바꿨어요.";
    const next = recalculate
      ? "이전 비교 결과는 지웠어요. 종료 조건은 그대로예요. 다시 계산해 주세요."
      : "종료 조건을 입력해 전후 비교를 확인해 주세요.";
    setLinkNotice(updated.diagnosis_id === null ? null : `${done} ${next}`);
    notify.success(updated.diagnosis_id === null ? "진단 연결을 풀었어요" : done.replace(/\.$/, ""));
  };

  const changeLink = async (request: ContractDiagnosisLinkRequest): Promise<LinkAttempt> => {
    setLinking(true);
    setUnlinkFailure(null);
    try {
      showLink(await linkContractDiagnosis(detail.id, request), "released");
      setPicking(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return null;
    } catch (reason) {
      let next = linkFailure(reason, request.diagnosis_id !== null);
      if (next.kind === "check_contract") {
        try {
          // 계약이 남아 있으면 고른 진단이 사라진 것이다. 그 사이 풀린 연결도 함께 반영한다
          showLink(await getContract(detail.id), "expired");
          return { failure: DIAGNOSIS_GONE, reloadList: true };
        } catch (error) {
          next = linkFailure(error, false);
        }
      }
      if (next.kind === "message") return { failure: next };
      if (next.kind === "reload") {
        onReload();
      } else {
        setApplication(null);
        setStage("not_found");
        setPicking(false);
      }
      return null;
    } finally {
      setLinking(false);
    }
  };

  const unlink = async () => {
    const attempt = await changeLink({ diagnosis_id: null });
    if (attempt) setUnlinkFailure(attempt.failure);
  };

  const submit = async () => {
    // 연결을 바꾸는 동안 계산하면 이전 연결의 결과가 남는다. 삭제 중인 계약도 계산하지 않는다
    if (linking || deleting) return;
    const { body, errors: invalid } = buildApplyRequest(form);
    if (!body) {
      setErrors(invalid);
      // 오류 문구가 칸 아래에 그려진 뒤 첫 오류 칸으로 데려간다
      requestAnimationFrame(() =>
        alertAt(document.querySelector('[aria-invalid="true"]')?.closest("[data-field]"), "종료 조건을 확인해 주세요"),
      );
      return;
    }
    setErrors({});
    setFailure(null);
    setCalculated(false);
    setSubmitting(true);
    try {
      setApplication(await applyContract(detail.id, body));
      setCalculated(true);
      notify.success("계약 조건을 손익에 반영했어요");
      setLinkNotice(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (reason) {
      const next = applyFailure(reason);
      if (next.kind === "message") {
        setFailure(next);
        notify.error(next.title, { description: next.description });
      } else {
        // 계약 상태가 바뀌었으면 지난 비교를 남기지 않는다
        setApplication(null);
        setStage(next.kind);
        if (next.kind === "unlinked") {
          setDiagnosisId(null);
          setUnlinkedReason("expired");
          setCleared(true);
          setLinkNotice(null);
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const reviewLink = (label: string) => (
    <Link href={contractReviewHref(detail.id, { fromRecords })} className={CONTRACT_ACTION_CLASS}>
      {label}
    </Link>
  );

  if (stage === "processing" || stage === "failed") {
    return (
      <ContractAnalysisStatus
        detail={{ ...detail, status: stage }}
        {...{ poll, onCheck, onReupload, onDeleteBusyChange, onDeleted }}
      />
    );
  }

  const linkButtonClass = cn(CONTRACT_ACTION_CLASS, "disabled:opacity-60");

  return (
    <ContractFrame
      {...RESULT_FRAME}
      title={stage === "unlinked" ? "확인한 계약이에요" : RESULT_FRAME.title}
      description={stage === "not_found" ? undefined : diagnosisHeadline(diagnosis)}
      // 휴지통은 기록 목록에서 연 경우에만 둔다
      headerAction={
        fromRecords &&
        stage !== "not_found" && (
          <ContractDeleteButton
            variant="icon"
            contractId={detail.id}
            status={detail.status}
            disabled={linking || submitting}
            onBusyChange={setDeleting}
            onDeleted={onDeleted}
          />
        )
      }
    >
      {usesSampleCostsForLiveDiagnosis() ? (
        <SampleDataNotice>
          비교 숫자는 예시 비용이에요. 진단의 주소·월세는 실제 값이지만, 계약과 전후 비교는 예시 비용으로 계산해 서로
          다를 수 있어요. 판단에 쓰지 마세요.
        </SampleDataNotice>
      ) : (
        isMockMode() && <SampleDataNotice>예시 응답으로 계산한 결과예요. 판단에 쓰지 마세요.</SampleDataNotice>
      )}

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
          <UnlinkedNotice reason={unlinkedReason}>
            <button
              type="button"
              onClick={() => setPicking(true)}
              disabled={linking || deleting}
              className="flex min-h-12 w-full items-center justify-center rounded-xl border border-primary bg-card px-4 text-sm font-bold text-primary hover:bg-primary-soft disabled:opacity-60"
            >
              내 진단과 연결하고 비교 보기
            </button>
          </UnlinkedNotice>
          <ConfirmedTerms terms={detail.terms} />
          <ContractResultFindings
            detail={{ ...detail, judgments }}
            onJudgmentsChange={(next) => setJudgments(next.judgments)}
          />
          {reviewLink("확인한 조건 보기")}
        </>
      )}

      {stage === "comparable" && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setPicking(true)}
              disabled={linking || submitting || deleting}
              className={linkButtonClass}
            >
              진단 바꾸기
            </button>
            <button
              type="button"
              onClick={() => setConfirmingUnlink(true)}
              disabled={linking || submitting || deleting}
              className={linkButtonClass}
            >
              {linking && !picking ? "해제하는 중…" : "연결 해제"}
            </button>
          </div>
          {unlinkFailure && <ContractNotice {...unlinkFailure} />}
          {linkNotice && (
            <p role="status" className="rounded-2xl bg-primary-soft px-4 py-3 text-sm font-semibold text-ink-700">
              {linkNotice}
            </p>
          )}
          {calculated && (
            <p
              role="status"
              className="rounded-2xl border border-success-line bg-success-soft px-4 py-3 text-sm font-semibold text-success-700"
            >
              확인한 조건을 반영해 계산했어요.
            </p>
          )}
          {application && usesSampleCostsForLiveDiagnosis() && (
            // 상단 안내는 스크롤하면 보이지 않아 비교 바로 위에서 한 번 더 알린다
            <SampleDataNotice>
              아래의 ‘내 진단 입력’과 손익은 연결한 진단의 값이 아니라 예시 비용이에요.
            </SampleDataNotice>
          )}
          {application && <ContractComparison application={application} />}
          <ContractExitForm
            title={application || cleared ? "종료 조건 바꿔 다시 계산" : "언제 그만두는 경우를 계산할까요?"}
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
            disabled={deleting}
            submitLabel={application || cleared ? "다시 계산하기" : "전후 비교 보기"}
            secondary={Boolean(application || cleared)}
            onChange={(patch) => {
              setForm((previous) => ({ ...previous, ...patch }));
              setErrors({});
              setFailure(null);
            }}
            onSubmit={submit}
          />
          <ContractResultFindings
            detail={{ ...detail, judgments }}
            onJudgmentsChange={(next) => setJudgments(next.judgments)}
          />
          {reviewLink("조건 다시 확인")}
        </>
      )}

      <p className="text-center text-xs text-ink-500">{detail.notice}</p>

      <ContractDiagnosisPicker
        open={picking}
        onOpenChange={setPicking}
        currentId={diagnosisId}
        currentCategoryId={diagnosis.kind === "ready" ? diagnosis.categoryId : null}
        submitting={linking}
        onLink={changeLink}
        onStartDiagnosis={onStartDiagnosis}
      />
      <AlertDialog open={confirmingUnlink} onOpenChange={setConfirmingUnlink}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogIcon tone="warning">
              <Unlink />
            </AlertDialogIcon>
            <AlertDialogTitle>진단 연결을 풀까요?</AlertDialogTitle>
            <AlertDialogDescription>
              이 계약으로 계산한 전후 비교 결과가 지워져요. 진단과 계약 기록은 그대로 남아요.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>닫기</AlertDialogCancel>
            <AlertDialogAction onClick={unlink}>연결 해제</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Celebration
        open={celebrating}
        title="계약서 검토를 마쳤어요!"
        description={
          diagnosisId === null
            ? "계약 조건을 정리했어요. 아래에서 꼭 확인할 조항을 살펴보세요."
            : "계약 조건을 정리했어요. 꼭 확인할 조항을 살펴보고, 종료 조건을 넣으면 손익 전후도 비교해 드려요."
        }
        onClose={closeCelebration}
      />
    </ContractFrame>
  );
}

/**
 * 조항 결과. 판정(`judgments`)이 있으면 판정 화면을, 판정 기능 전에 분석한 계약은 옛 결과
 * (`findings`와 `law_check`)를 그대로 보여 준다 (SCRUM-268).
 */
function ContractResultFindings({
  detail,
  onJudgmentsChange,
}: {
  detail: ContractDetail;
  onJudgmentsChange: (detail: ContractDetail) => void;
}) {
  // 직접 입력한 계약은 분석하지 않아 findings 가 비어 있다. '위험 조항 없음'으로 보이지 않게 따로 알린다
  if (detail.source === "manual") return <ManualContractNotice />;
  return detail.judgments ? (
    <ContractJudgmentsSection contractId={detail.id} judgments={detail.judgments} onChange={onJudgmentsChange} />
  ) : (
    <ContractFindings findings={detail.findings} lawCheck={detail.law_check} />
  );
}
