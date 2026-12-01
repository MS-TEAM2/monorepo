"use client";

import { CircleCheck, Hourglass, Trash } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";

import { ErrorNotice } from "@/components/feedback/error-notice";
import { CONTRACT_ACTION_CLASS, ContractAction, ContractFrame } from "@/components/screens/contract-frame";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { deleteContract } from "@/lib/api/contracts";
import type { ApiErrorKind } from "@/lib/api/errors";
import {
  CONTRACT_DELETED_COPY,
  contractDeleteConfirm,
  contractDeleteFailure,
  type ContractDeleted,
} from "@/lib/contract-delete";
import type { ContractDetail } from "@/lib/api/contracts";
import { contractHref } from "@/lib/routes";

/**
 * S08 계약 삭제 버튼 (SCRUM-162, A19). 확인 창에서 지울 대상과 복구 불가를 알린 뒤 삭제한다.
 * 확인 창을 연 때부터 삭제가 끝날 때까지 onBusyChange(true) 로 알려, 화면이 다른 동작과 상태 조회를 멈추게 한다.
 * 삭제에 성공하면 화면이 바뀌므로 풀지 않는다.
 */
export function ContractDeleteButton({
  contractId,
  status,
  disabled = false,
  onBusyChange,
  onDeleted,
}: {
  contractId: string;
  /** 분석 중·실패한 계약은 확인 창에 알맞은 삭제 대상을 보여 준다 */
  status: ContractDetail["status"];
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onDeleted: (result: ContractDeleted) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiErrorKind | null>(null);
  /** 삭제 요청 중. 확인 창이 닫히면서 잠금이 풀리지 않게 한다 */
  const running = useRef(false);
  const confirmCopy = contractDeleteConfirm(status);

  const toggleConfirm = (open: boolean) => {
    setConfirming(open);
    if (!running.current) onBusyChange?.(open);
  };

  const run = async () => {
    if (running.current) return;
    running.current = true;
    setConfirming(false);
    setError(null);
    setPending(true);
    onBusyChange?.(true);
    let result: ContractDeleted;
    try {
      result = await deleteContract(contractId);
    } catch (reason) {
      const failure = contractDeleteFailure(reason);
      if (failure.kind === "error") {
        running.current = false;
        setError(failure.error);
        setPending(false);
        onBusyChange?.(false);
        return;
      }
      result = failure.result;
    }
    onDeleted(result);
  };

  return (
    <div className="space-y-2">
      {error && (
        <ErrorNotice kind={error} context="삭제하지 못했어요. 계약 기록은 그대로예요." onRetry={() => void run()} />
      )}
      <button
        type="button"
        disabled={disabled || pending}
        onClick={() => toggleConfirm(true)}
        className="flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl border border-destructive-line bg-destructive-soft px-4 text-sm font-bold text-destructive disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Trash className="size-4" aria-hidden="true" />
        {pending ? "삭제하는 중…" : "이 계약 기록 삭제"}
      </button>
      <AlertDialog open={confirming} onOpenChange={toggleConfirm}>
        <AlertDialogContent className="max-w-80 gap-3 p-5 sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-base font-extrabold text-foreground">
              이 계약 기록을 삭제할까요?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-ink-600">{confirmCopy.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="list-disc pl-5 text-left text-sm text-ink-600">
            {confirmCopy.targets.map((target) => (
              <li key={target}>{target}</li>
            ))}
          </ul>
          <AlertDialogFooter className="flex-row">
            <AlertDialogCancel className="h-11 flex-1 rounded-xl text-sm font-bold sm:flex-none">
              닫기
            </AlertDialogCancel>
            <AlertDialogAction
              className="h-11 flex-1 rounded-xl bg-destructive text-sm font-bold text-white hover:bg-destructive/90 sm:flex-none"
              onClick={() => void run()}
            >
              삭제
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** 삭제를 마친 S08. 계약 내용은 더 보여 주지 않고 다음 행동만 남긴다 (R6) */
export function ContractDeletedView({
  frame,
  result,
  onUploadNew,
}: {
  frame: { title: string; step: number };
  result: ContractDeleted;
  onUploadNew: () => void;
}) {
  const copy = CONTRACT_DELETED_COPY[result];
  const Icon = result === "deleting" ? Hourglass : CircleCheck;
  return (
    <ContractFrame {...frame}>
      <div role="status" className="flex gap-2 rounded-2xl border border-border bg-secondary p-4">
        <Icon className="mt-0.5 size-4 shrink-0 text-success-500" aria-hidden="true" />
        <div className="space-y-0.5">
          <p className="text-sm font-bold text-success-500">{copy.title}</p>
          <p className="text-sm text-ink-500">{copy.description}</p>
        </div>
      </div>
      <Link href={contractHref(null)} className={CONTRACT_ACTION_CLASS}>
        계약서 기록 보기
      </Link>
      <ContractAction onClick={onUploadNew}>새로 올리기</ContractAction>
    </ContractFrame>
  );
}
