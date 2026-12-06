"use client";

import { CircleCheck, Hourglass, Trash } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";

import { notify } from "@/components/feedback/toast";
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
  AlertDialogIcon,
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
import { CONTRACT_RECORDS_PATH } from "@/lib/my-report-view";

/**
 * S08 계약 삭제 버튼 (SCRUM-162, A19). 확인 창에서 지울 대상과 복구 불가를 알린 뒤 삭제한다.
 * 확인 창을 연 때부터 삭제가 끝날 때까지 onBusyChange(true) 로 알려, 화면이 다른 동작과 상태 조회를 멈추게 한다.
 * 삭제에 성공하면 화면이 바뀌므로 풀지 않는다.
 */
export function ContractDeleteButton({
  contractId,
  status,
  disabled = false,
  variant = "block",
  onBusyChange,
  onDeleted,
}: {
  contractId: string;
  /** 분석 중·실패한 계약은 확인 창에 알맞은 삭제 대상을 보여 준다 */
  status: ContractDetail["status"];
  disabled?: boolean;
  /** `icon` 은 화면 상단에 두는 휴지통 아이콘 버튼. 실패하면 토스트로만 알린다 */
  variant?: "block" | "icon";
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
        notify.error("삭제하지 못했어요", { description: "계약 기록은 그대로예요." });
        setPending(false);
        onBusyChange?.(false);
        return;
      }
      result = failure.result;
    }
    notify.success(result === "deleting" ? "계약 기록 삭제를 요청했어요" : "계약 기록을 삭제했어요");
    onDeleted(result);
  };

  const trigger =
    variant === "icon" ? (
      <button
        type="button"
        disabled={disabled || pending}
        onClick={() => toggleConfirm(true)}
        aria-label={pending ? "삭제하는 중" : "이 계약 기록 삭제"}
        className="flex size-11 shrink-0 items-center justify-center rounded-xl text-destructive hover:bg-destructive-soft disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Trash className="size-5" aria-hidden="true" />
      </button>
    ) : (
      <button
        type="button"
        disabled={disabled || pending}
        onClick={() => toggleConfirm(true)}
        className="flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl border border-destructive-line bg-destructive-soft px-4 text-sm font-bold text-destructive disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Trash className="size-4" aria-hidden="true" />
        {pending ? "삭제하는 중…" : "이 계약 기록 삭제"}
      </button>
    );

  return (
    <div className={variant === "icon" ? undefined : "space-y-2"}>
      {error && variant === "block" && (
        <ErrorNotice kind={error} context="삭제하지 못했어요. 계약 기록은 그대로예요." onRetry={() => void run()} />
      )}
      {trigger}
      <AlertDialog open={confirming} onOpenChange={toggleConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogIcon tone="destructive">
              <Trash />
            </AlertDialogIcon>
            <AlertDialogTitle>이 계약 기록을 삭제할까요?</AlertDialogTitle>
            <AlertDialogDescription>{confirmCopy.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="list-disc space-y-0.5 rounded-2xl bg-secondary py-3 pr-3 pl-7 text-left text-sm text-ink-700">
            {confirmCopy.targets.map((target) => (
              <li key={target}>{target}</li>
            ))}
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel>닫기</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void run()}>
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
      {/* 남은 기록을 모두 보고 정리할 수 있는 계약서 검토 전체(/contract/records)로 간다. 계약서 탭에 머문다 */}
      <Link href={CONTRACT_RECORDS_PATH} className={CONTRACT_ACTION_CLASS}>
        계약서 기록 보기
      </Link>
      <ContractAction onClick={onUploadNew}>새로 올리기</ContractAction>
    </ContractFrame>
  );
}
