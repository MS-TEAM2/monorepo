"use client";

import { CheckCheck, ListChecks, Trash } from "lucide-react";
import { useState } from "react";

import { ErrorNotice } from "@/components/feedback/error-notice";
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
import type { BulkDeleteResponse } from "@/lib/api/diagnoses";
import type { ApiErrorKind } from "@/lib/api/errors";
import type { PageResponse } from "@/lib/record-pages";
import {
  BULK_DELETE_CONFIRM,
  BULK_DELETE_MAX,
  bulkDeleteFailure,
  bulkDeleteNotice,
  deleteAllNotice,
  deleteAllRecords,
  isSelectionFull,
  removedIds,
  toggleSelection,
  type RecordNoun,
  type Selection,
} from "@/lib/record-selection";
import { cn } from "@/lib/utils";

const EMPTY: Selection = new Set<string>();

/**
 * 전체 보기의 선택 삭제 상태 (SCRUM-344). `선택 삭제` → 고르기(또는 `전체 선택`) → 아래 `삭제` → 확인 창.
 * - 고른 것: A39·A40 을 한 번 부르고, 응답의 세 묶음을 목록에서 뺀다(remove).
 * - 전체 선택: 받아 둔 쪽뿐 아니라 모든 기록이다. 목록으로 ID 를 모아 50개씩 지우고(deleteAllRecords) 목록을 다시 받는다.
 *   전체 선택한 뒤 하나를 풀면 받아 둔 기록에서 그 하나만 뺀 선택으로 바뀐다.
 * 실패하면 고른 상태를 그대로 두고 오류 안내를 띄운다. 성공하면 선택 모드를 닫는다.
 */
export function useBulkDelete({
  noun,
  bulkDelete,
  remove,
  list,
  reload,
  total,
  loadedIds,
  onDeleted,
}: {
  noun: RecordNoun;
  bulkDelete: (ids: string[]) => Promise<BulkDeleteResponse>;
  remove: (ids: readonly string[]) => void;
  /** 전체 선택을 지울 때 모든 ID 를 모으는 목록 조회(A10·A32) */
  list: (options: { limit?: number; cursor?: string }) => Promise<PageResponse<{ id: string }>>;
  /** 전체 선택을 지운 뒤 목록을 처음부터 다시 받는다 */
  reload: () => void;
  /** 전체 개수(`total`). 전체 선택의 고른 수다 */
  total: number | null;
  /** 받아 둔 기록 ID. 전체 선택에서 하나를 풀 때 쓴다 */
  loadedIds: readonly string[];
  /** 지운(다시 볼 수 없는) ID 를 받는다. 진단은 화면 상태가 들고 있는 진단 ID 를 비운다 */
  onDeleted?: (ids: readonly string[]) => void;
}) {
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Selection>(EMPTY);
  const [all, setAll] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiErrorKind | null>(null);

  const count = all ? (total ?? 0) : selected.size;

  const clear = () => {
    setAll(false);
    setSelected(EMPTY);
  };

  const close = () => {
    setSelecting(false);
    clear();
    setError(null);
  };

  const finish = (gone: readonly string[]) => {
    onDeleted?.(gone);
    setPending(false);
    close();
  };

  const runAll = async () => {
    const result = await deleteAllRecords(list, bulkDelete);
    if (result.removed.length > 0) {
      onDeleted?.(result.removed);
      reload();
    }
    const notice = deleteAllNotice(result, noun);
    notify[notice.kind](notice.title, { description: notice.description });
    if (result.error !== null) {
      setError(bulkDeleteFailure(result.error));
      setPending(false);
      return;
    }
    setPending(false);
    close();
  };

  const runSelected = async () => {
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
    finish(gone);
    const notice = bulkDeleteNotice(response, noun);
    notify[notice.kind](notice.title, { description: notice.description });
  };

  const run = async () => {
    if (pending || count === 0) return;
    setConfirming(false);
    setError(null);
    setPending(true);
    await (all ? runAll() : runSelected());
  };

  return {
    noun,
    selecting,
    selected,
    all,
    count,
    confirming,
    pending,
    error,
    /** 최대만큼 골랐는지(전체 선택은 나눠 지우므로 제한이 없다) */
    full: !all && isSelectionFull(selected),
    isSelected: (id: string) => all || selected.has(id),
    start: () => setSelecting(true),
    close,
    toggle: (id: string) => {
      if (all) {
        setAll(false);
        setSelected(new Set(loadedIds.filter((loaded) => loaded !== id).slice(0, BULK_DELETE_MAX)));
        return;
      }
      setSelected((previous) => toggleSelection(previous, id));
    },
    /** 모든 기록을 고르거나 푼다 */
    toggleAll: () => {
      if (all) clear();
      else {
        setSelected(EMPTY);
        setAll(true);
      }
    },
    setConfirming: (open: boolean) => setConfirming(open && count > 0),
    run: (): void => {
      void run();
    },
  };
}

export type BulkDeleteState = ReturnType<typeof useBulkDelete>;

const TOOL_BUTTON =
  "inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-sm font-bold text-ink-600 transition-colors hover:text-primary disabled:cursor-not-allowed disabled:opacity-60";

/**
 * 전체 보기 목록 위의 선택 삭제 줄. 처음에는 `선택 삭제`만 있고, 누르면 `전체 선택`(모두 고르면 `전체 해제`) · `삭제(N)` · `취소`가 된다.
 * 삭제는 하나 이상 골랐을 때만 누를 수 있고, 확인 창을 거친다. 최대만큼 고르면 더 고를 수 없다고 알리고,
 * 실패하면 줄 아래에 오류 안내와 다시 시도를 둔다. 지울 기록이 없으면 숨긴다
 */
export function RecordDeleteTools({
  state,
  hasItems,
  onLogin,
}: {
  state: Pick<
    BulkDeleteState,
    | "noun"
    | "selecting"
    | "all"
    | "count"
    | "full"
    | "confirming"
    | "pending"
    | "error"
    | "start"
    | "close"
    | "toggleAll"
    | "setConfirming"
    | "run"
  >;
  hasItems: boolean;
  onLogin: () => void;
}) {
  if (!hasItems && !state.selecting) return null;
  const { count } = state;
  if (!state.selecting) {
    return (
      <div className="-mt-1 flex items-center justify-end">
        <button type="button" onClick={state.start} className={TOOL_BUTTON}>
          <ListChecks className="size-4" aria-hidden="true" />
          선택 삭제
        </button>
      </div>
    );
  }
  return (
    <div className="-mt-1 space-y-2">
      <div className="flex items-center justify-end gap-1">
        <button
          type="button"
          onClick={state.toggleAll}
          disabled={state.pending}
          aria-pressed={state.all}
          className={TOOL_BUTTON}
        >
          <CheckCheck className="size-4" aria-hidden="true" />
          {state.all ? "전체 해제" : "전체 선택"}
        </button>
        <button
          type="button"
          onClick={() => state.setConfirming(true)}
          disabled={count === 0 || state.pending}
          aria-live="polite"
          className={cn(TOOL_BUTTON, "text-destructive hover:bg-destructive-soft hover:text-destructive")}
        >
          <Trash className="size-4" aria-hidden="true" />
          {state.pending ? "삭제하는 중…" : count > 0 ? `삭제(${count})` : "삭제"}
        </button>
        <button type="button" onClick={state.close} disabled={state.pending} className={TOOL_BUTTON}>
          취소
        </button>
      </div>
      {state.full && (
        <p role="status" className="text-right text-xs font-bold text-ink-500">
          한 번에 {BULK_DELETE_MAX}개까지 지울 수 있어요
        </p>
      )}
      {state.error && (
        <ErrorNotice
          kind={state.error}
          context="삭제하지 못했어요. 고른 기록은 그대로예요."
          onRetry={state.run}
          onLogin={onLogin}
        />
      )}
      <AlertDialog open={state.confirming} onOpenChange={state.setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogIcon tone="destructive">
              <Trash />
            </AlertDialogIcon>
            <AlertDialogTitle>
              {state.all
                ? `${state.noun} ${count}개를 모두 삭제할까요?`
                : `고른 ${state.noun} ${count}개를 삭제할까요?`}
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
    </div>
  );
}
