"use client";

import { Trash } from "lucide-react";
import { useState } from "react";

import { ErrorNotice } from "@/components/feedback/error-notice";
import { notify } from "@/components/feedback/toast";
import { StickyActions } from "@/components/screens/sticky-actions";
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
import type { BulkDeleteResponse } from "@/lib/api/diagnoses";
import type { ApiErrorKind } from "@/lib/api/errors";
import {
  BULK_DELETE_CONFIRM,
  BULK_DELETE_MAX,
  bulkDeleteFailure,
  bulkDeleteNotice,
  isSelectionFull,
  removedIds,
  toggleSelection,
  type RecordNoun,
  type Selection,
} from "@/lib/record-selection";

const EMPTY: Selection = new Set<string>();

/**
 * 전체 보기의 선택 삭제 상태 (SCRUM-344). 선택 모드 → 고르기 → 확인 창 → A39·A40.
 * 실패하면 고른 항목을 그대로 두고 오류 안내를 띄운다. 성공하면 응답의 세 묶음을 목록에서 빼고(remove) 선택 모드를 닫는다.
 */
export function useBulkDelete({
  noun,
  bulkDelete,
  remove,
  onDeleted,
}: {
  noun: RecordNoun;
  bulkDelete: (ids: string[]) => Promise<BulkDeleteResponse>;
  remove: (ids: readonly string[]) => void;
  /** 지운(다시 볼 수 없는) ID 를 받는다. 진단은 화면 상태가 들고 있는 진단 ID 를 비운다 */
  onDeleted?: (ids: readonly string[]) => void;
}) {
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Selection>(EMPTY);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiErrorKind | null>(null);

  const close = () => {
    setSelecting(false);
    setSelected(EMPTY);
    setError(null);
  };

  const run = async () => {
    if (pending || selected.size === 0) return;
    setConfirming(false);
    setError(null);
    setPending(true);
    let response: BulkDeleteResponse;
    try {
      response = await bulkDelete([...selected]);
    } catch (reason) {
      setError(bulkDeleteFailure(reason));
      setPending(false);
      notify.error("삭제하지 못했어요", { description: "고른 기록은 그대로예요." });
      return;
    }
    const gone = removedIds(response);
    remove(gone);
    onDeleted?.(gone);
    setPending(false);
    close();
    const notice = bulkDeleteNotice(response, noun);
    notify[notice.kind](notice.title, { description: notice.description });
  };

  return {
    noun,
    selecting,
    selected,
    confirming,
    pending,
    error,
    start: () => setSelecting(true),
    close,
    toggle: (id: string) => setSelected((previous) => toggleSelection(previous, id)),
    clear: () => setSelected(EMPTY),
    setConfirming: (open: boolean) => setConfirming(open && selected.size > 0),
    run: (): void => {
      void run();
    },
  };
}

export type BulkDeleteState = ReturnType<typeof useBulkDelete>;

/** 목록 제목 옆의 `선택`·`취소`. 지울 기록이 없으면 숨긴다 */
export function SelectToggle({
  state,
  hasItems,
}: {
  state: Pick<BulkDeleteState, "selecting" | "pending" | "start" | "close">;
  hasItems: boolean;
}) {
  if (!hasItems && !state.selecting) return null;
  return (
    <button
      type="button"
      onClick={state.selecting ? state.close : state.start}
      disabled={state.pending}
      className="mr-2 ml-auto inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-bold text-ink-600 hover:text-primary disabled:text-ink-400"
    >
      {state.selecting ? "취소" : "선택"}
    </button>
  );
}

/**
 * 선택 모드의 아래쪽 줄. 고른 수, 선택 해제, 삭제. 엄지가 닿게 화면 아래에 붙는다.
 * 최대만큼 고르면 더 고를 수 없다고 알린다. 실패하면 줄 위에 오류 안내와 다시 시도를 둔다
 */
export function BulkDeleteBar({
  state,
  onLogin,
}: {
  state: Pick<
    BulkDeleteState,
    "noun" | "selecting" | "selected" | "confirming" | "pending" | "error" | "clear" | "setConfirming" | "run"
  >;
  onLogin: () => void;
}) {
  if (!state.selecting) return null;
  const count = state.selected.size;
  return (
    <StickyActions className="space-y-2">
      {state.error && (
        <ErrorNotice
          kind={state.error}
          context="삭제하지 못했어요. 고른 기록은 그대로예요."
          onRetry={state.run}
          onLogin={onLogin}
        />
      )}
      {isSelectionFull(state.selected) && (
        <p role="status" className="text-center text-xs font-bold text-ink-500">
          한 번에 {BULK_DELETE_MAX}개까지 지울 수 있어요
        </p>
      )}
      <div className="flex items-center gap-2 rounded-2xl border border-border bg-card p-2 shadow-sm">
        <p aria-live="polite" className="flex-1 pl-2 text-sm font-bold text-foreground tabular-nums">
          {count}개 선택
        </p>
        <button
          type="button"
          onClick={state.clear}
          disabled={count === 0 || state.pending}
          className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-bold text-ink-600 hover:text-primary disabled:text-ink-300"
        >
          선택 해제
        </button>
        <button
          type="button"
          onClick={() => state.setConfirming(true)}
          disabled={count === 0 || state.pending}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-destructive-line bg-destructive-soft px-4 text-sm font-bold text-destructive disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Trash className="size-4" aria-hidden="true" />
          {state.pending ? "삭제하는 중…" : "삭제"}
        </button>
      </div>
      <AlertDialog open={state.confirming} onOpenChange={state.setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogIcon tone="destructive">
              <Trash />
            </AlertDialogIcon>
            <AlertDialogTitle>
              고른 {state.noun} {count}개를 삭제할까요?
            </AlertDialogTitle>
            <AlertDialogDescription>{BULK_DELETE_CONFIRM[state.noun]}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>닫기</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={state.run}>
              삭제
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </StickyActions>
  );
}
