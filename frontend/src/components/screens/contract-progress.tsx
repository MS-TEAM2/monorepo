"use client";

import { ContractScan } from "@/components/illustrations";
import { CircleAlert } from "lucide-react";
import { useState } from "react";

import { SampleDataNotice } from "@/components/feedback/sample-data";
import { ContractDeleteButton } from "@/components/screens/contract-delete";
import { ContractAction, ContractFrame, ContractNotice } from "@/components/screens/contract-frame";
import { ProgressSteps } from "@/components/screens/diagnosis-progress";
import type { ContractDetail } from "@/lib/api/contracts";
import { isMockMode } from "@/lib/api/mock";
import {
  ANALYSIS_STEP_LABELS,
  doneSteps,
  failureGuide,
  originalNotice,
  type PollNotice,
  type PollState,
} from "@/lib/contract-progress";
import type { ContractDeleted } from "@/lib/contract-delete";

export type AnalysisActions = {
  /** 자동 조회를 멈춘 뒤 사용자가 누른다 */
  onCheck: () => void;
  /** 같은 진단에 연결해 계약서를 다시 올리러 간다 */
  onReupload: (diagnosisId: string | null) => void;
  /** 삭제(A19)를 확인하거나 요청하는 동안 상태 조회를 멈추게 한다 */
  onDeleteBusyChange: (busy: boolean) => void;
  onDeleted: (result: ContractDeleted) => void;
};

/** S07·S08 아직 분석 중이거나 분석에 실패한 계약 */
export function ContractAnalysisStatus({
  detail,
  poll,
  onCheck,
  onReupload,
  onDeleteBusyChange,
  onDeleted,
}: AnalysisActions & { detail: ContractDetail; poll: PollState }) {
  const failed = detail.status === "failed";
  const [deleting, setDeleting] = useState(false);
  return (
    <ContractFrame title={failed ? "분석에 실패했어요" : "계약서를 분석하고 있어요"} step={0}>
      {isMockMode() && (
        <SampleDataNotice>예시 응답으로 보여 주는 분석 상태예요. 실제 분석이 아니에요.</SampleDataNotice>
      )}
      {/* 삭제하는 동안 `다시 확인`·`다시 올리기`를 막는다 */}
      <fieldset disabled={deleting} className="min-w-0 space-y-4 disabled:opacity-60">
        {failed ? (
          <AnalysisFailure detail={detail} onReupload={onReupload} />
        ) : (
          <AnalysisProgress step={detail.step} poll={poll} onCheck={onCheck} />
        )}
      </fieldset>
      <ContractDeleteButton
        contractId={detail.id}
        status={detail.status}
        onBusyChange={(busy) => {
          setDeleting(busy);
          onDeleteBusyChange(busy);
        }}
        onDeleted={onDeleted}
      />
      <p className="text-center text-xs text-ink-500">{detail.notice}</p>
    </ContractFrame>
  );
}

const POLL_NOTICES: Record<PollNotice, { title: string; description: string; manual: boolean }> = {
  retrying: {
    title: "상태를 확인하지 못했어요",
    description: "마지막으로 확인한 단계를 보여 주고 있어요. 잠시 뒤 자동으로 다시 확인해요.",
    manual: false,
  },
  unreachable: {
    title: "상태를 확인하지 못했어요",
    description: "자동 확인을 멈췄어요. 인터넷 연결을 확인한 뒤 다시 확인해 주세요.",
    manual: true,
  },
  too_long: {
    title: "분석이 평소보다 오래 걸려요",
    description: "자동 확인을 멈췄어요. 잠시 후 다시 확인해 주세요.",
    manual: true,
  },
};

function AnalysisProgress({
  step,
  poll,
  onCheck,
}: {
  step: ContractDetail["step"];
  poll: PollState;
  onCheck: () => void;
}) {
  const done = doneSteps(step);
  const notice = poll.notice ? POLL_NOTICES[poll.notice] : null;
  return (
    <>
      {/* 단계 목록 아래에 두면 휴대폰에서 `다시 확인` 버튼이 하단 탭에 가린다 */}
      {notice && (
        <ContractNotice title={notice.title} description={notice.description}>
          {notice.manual && <ContractAction onClick={onCheck}>다시 확인</ContractAction>}
        </ContractNotice>
      )}
      <section className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-sm">
        {/* 자동 확인이 멈추면 훑는 그림도 멈춘 것처럼 보이도록 반복을 끈다 */}
        <ContractScan loop={!notice?.manual} className="mx-auto max-w-40" />
        <div role="status">
          <h2 className="font-extrabold text-foreground">{ANALYSIS_STEP_LABELS[done]} 단계예요</h2>
        </div>
        <ProgressSteps steps={ANALYSIS_STEP_LABELS} done={done} />
        {!notice?.manual && (
          <p className="text-sm text-ink-500">
            {poll.slow
              ? "평소보다 오래 걸리고 있어요. 이 화면을 열어 두면 계속 확인해요."
              : "이 화면을 열어 두면 분석 상태를 자동으로 확인해요."}
          </p>
        )}
      </section>
    </>
  );
}

function AnalysisFailure({
  detail,
  onReupload,
}: {
  detail: ContractDetail;
  onReupload: AnalysisActions["onReupload"];
}) {
  const guide = failureGuide(detail.error_code);
  return (
    <section className="space-y-4 rounded-3xl border border-border bg-card p-5 shadow-sm">
      <div role="alert" className="flex items-start gap-3">
        <CircleAlert className="mt-0.5 size-5 shrink-0 text-destructive-700" aria-hidden="true" />
        <div className="space-y-1">
          <h2 className="font-extrabold text-foreground">{guide.title}</h2>
          <p className="text-sm text-ink-600">{guide.description}</p>
        </div>
      </div>
      {guide.tips.length > 0 && (
        <div className="space-y-1 rounded-2xl bg-secondary p-4">
          <h3 className="text-sm font-bold text-foreground">이렇게 다시 찍어 주세요</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink-600">
            {guide.tips.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-sm text-ink-600">{originalNotice(detail.original_deleted)}</p>
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => onReupload(detail.diagnosis_id)}
          className="min-h-12 w-full rounded-2xl bg-primary font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          다시 올리기
        </button>
        <p className="text-center text-xs text-ink-500">동의와 파일 선택부터 다시 해요.</p>
      </div>
    </section>
  );
}
