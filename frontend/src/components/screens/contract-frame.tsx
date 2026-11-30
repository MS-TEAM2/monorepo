import type { ReactNode } from "react";

import { CONTRACT_STAGE_LABELS } from "@/components/screens/contract-terms-form";
import { PageIntro } from "@/components/screens/page-intro";
import { StepProgress } from "@/components/screens/step-progress";

export type ContractFrameProps = { title: string; step: number };

export const REVIEW_FRAME: ContractFrameProps = { title: "계약 조건을 확인해 주세요", step: 1 };

/** 올린 계약서의 조건 확인(S07)과 반영 결과(S08)가 함께 쓰는 화면 틀 */
export function ContractFrame({
  title,
  step,
  description,
  children,
}: ContractFrameProps & { description?: string; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PageIntro eyebrow="계약서 검토" title={title} description={description} />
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
