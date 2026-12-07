"use client";

import { Trash } from "lucide-react";
import { useRef, useState } from "react";

import { notify } from "@/components/feedback/toast";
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
import { deleteDiagnosis } from "@/lib/api/diagnoses";
import { DIAGNOSIS_DELETE_CONFIRM, diagnosisDeleteFailure } from "@/lib/diagnosis-delete";

/**
 * 기록에서 연 진단 결과(S05) 오른쪽 위의 휴지통 (A12). 누르면 확인 창을 띄우고, 삭제하면 onDeleted 로 알린다.
 * 실패하면 진단은 그대로 두고 토스트로 알린다. 이미 지워졌으면(404) 지운 것으로 본다
 */
export function DiagnosisDeleteButton({ diagnosisId, onDeleted }: { diagnosisId: string; onDeleted: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const running = useRef(false);

  const run = async () => {
    if (running.current) return;
    running.current = true;
    setConfirming(false);
    setPending(true);
    try {
      const outcome = await deleteDiagnosis(diagnosisId);
      notify.success(outcome === "deleting" ? "진단 삭제를 요청했어요" : "진단을 삭제했어요");
    } catch (reason) {
      const failure = diagnosisDeleteFailure(reason);
      if (failure.kind === "error") {
        running.current = false;
        setPending(false);
        notify.error("삭제하지 못했어요", { description: "진단 기록은 그대로예요." });
        return;
      }
      notify.info("이미 지워진 진단이에요");
    }
    onDeleted();
  };

  return (
    <>
      <button
        type="button"
        disabled={pending}
        onClick={() => setConfirming(true)}
        aria-label={pending ? "삭제하는 중" : "이 진단 기록 삭제"}
        className="flex size-11 shrink-0 items-center justify-center rounded-xl text-destructive hover:bg-destructive-soft disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Trash className="size-5" aria-hidden="true" />
      </button>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogIcon tone="destructive">
              <Trash />
            </AlertDialogIcon>
            <AlertDialogTitle>이 진단 기록을 삭제할까요?</AlertDialogTitle>
            <AlertDialogDescription>{DIAGNOSIS_DELETE_CONFIRM}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>닫기</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void run()}>
              삭제
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
