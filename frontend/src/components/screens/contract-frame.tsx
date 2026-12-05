import type { ReactNode } from "react";

import { CONTRACT_STAGE_LABELS } from "@/components/screens/contract-terms-form";
import { PageIntro } from "@/components/screens/page-intro";
import { StepProgress } from "@/components/screens/step-progress";
import { Skeleton } from "@/components/ui/skeleton";
import { MascotSpinner } from "@/components/mascot";

export type ContractFrameProps = { title: string; step: number };

export const REVIEW_FRAME: ContractFrameProps = { title: "계약 조건을 확인해 주세요", step: 1 };

/** 올린 계약서의 조건 확인(S07)과 반영 결과(S08)가 함께 쓰는 화면 틀 */
export function ContractFrame({
  title,
  step,
  description,
  headerAction,
  children,
}: ContractFrameProps & {
  description?: string;
  /** 제목 오른쪽 위에 두는 보조 행동(예: 삭제 아이콘) */
  headerAction?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-xl space-y-4">
      {headerAction ? (
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <PageIntro eyebrow="계약서 검토" title={title} description={description} />
          </div>
          {headerAction}
        </div>
      ) : (
        <PageIntro eyebrow="계약서 검토" title={title} description={description} />
      )}
      <StepProgress labels={CONTRACT_STAGE_LABELS} step={step} />
      {children}
    </div>
  );
}

export function ContractNotice({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div role="alert" className="space-y-2 rounded-2xl border border-warning-line bg-warning-soft p-4">
      <p className="text-sm font-bold text-warning-700">{title}</p>
      <p className="text-sm text-ink-600">{description}</p>
      {children}
    </div>
  );
}

export const CONTRACT_ACTION_CLASS =
  "flex min-h-11 w-full items-center justify-center rounded-xl border border-input bg-card px-4 text-sm font-bold text-ink-700";

export function ContractAction({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={CONTRACT_ACTION_CLASS}>
      {children}
    </button>
  );
}

/** 계약을 불러오는 동안 보여 주는 카드 모양 자리. 동작 줄이기 설정에서는 깜빡이지 않는다 */
export function ContractLoading() {
  const bar = "motion-reduce:animate-none";
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <span className="sr-only">계약을 불러오는 중이에요…</span>
      <div aria-hidden="true" className="space-y-4 rounded-3xl border border-border bg-card p-5 shadow-sm">
        <Skeleton className={`h-5 w-2/5 ${bar}`} />
        {[0, 1, 2].map((row) => (
          <div key={row} className="space-y-2">
            <Skeleton className={`h-4 w-1/4 ${bar}`} />
            <Skeleton className={`h-12 w-full rounded-2xl ${bar}`} />
          </div>
        ))}
      </div>
      <p aria-hidden="true" className="flex items-center justify-center gap-1.5 text-sm text-ink-500">
        <MascotSpinner motion="lights" />
        계약을 불러오는 중이에요…
      </p>
    </div>
  );
}
