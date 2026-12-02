"use client";

import { ChevronRight, ListChecks } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { CATEGORIES } from "@/lib/categories";
import { accountSyncEnabled, loadAccountChecklistRecord } from "@/lib/checklist/account";
import { loadChecklistRecord, type ChecklistRecord } from "@/lib/checklist/progress";
import { summarizeChecklist, type ChecklistSummary } from "@/lib/checklist/summary";
import { formatRecordTime } from "@/lib/my-report-view";

const noSubscribe = () => () => {};

type CardState = { record: ChecklistRecord | null; updatedAt: string | null };

/**
 * 마이페이지 체크리스트 기록 (SCRUM-282). 로그인하면 계정 기록(A35)을, 불러오는 동안과 실패하면 이 브라우저 기록을 보여 준다.
 * 계정 기록이 없고 이 브라우저 기록만 있으면 체크리스트 화면처럼 계정에 올린다(lib/checklist/account.ts).
 */
function useChecklistCard(): CardState {
  // 정적 HTML 은 기록 없이 그리고, 브라우저에서 한 번 다시 그리며 이 브라우저 기록을 읽는다
  const hydrated = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  const local = useMemo(() => (hydrated ? loadChecklistRecord() : null), [hydrated]);
  const [account, setAccount] = useState<CardState | null>(null);
  useEffect(() => {
    if (!hydrated || !accountSyncEnabled()) return;
    const controller = new AbortController();
    void loadAccountChecklistRecord({ local, signal: controller.signal }).then((result) => {
      if (controller.signal.aborted || result.status === "failed") return;
      setAccount({ record: result.record, updatedAt: result.updatedAt });
    });
    return () => controller.abort();
  }, [hydrated, local]);
  return account ?? { record: local, updatedAt: null };
}

export function MyChecklistCard({ onOpen }: { onOpen: () => void }) {
  const { record, updatedAt } = useChecklistCard();
  const summary = useMemo(() => (record ? summarizeChecklist(record) : null), [record]);
  return <ChecklistCardView summary={summary} updatedAt={updatedAt} onOpen={onOpen} />;
}

/** 그리기만 하는 부분. 테스트에서 상태별로 그려 본다 */
export function ChecklistCardView({
  summary,
  updatedAt,
  onOpen,
}: {
  summary: ChecklistSummary | null;
  updatedAt: string | null;
  onOpen: () => void;
}) {
  const categoryName = summary ? (CATEGORIES.find((c) => c.id === summary.category)?.name ?? "") : "";
  const savedAt = updatedAt ? formatRecordTime(updatedAt) : "";
  return (
    <section
      aria-labelledby="my-checklist"
      className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-sm"
    >
      <div className="flex items-center gap-2">
        <span className="flex size-9 items-center justify-center rounded-xl bg-primary-soft text-primary">
          <ListChecks className="size-5" aria-hidden="true" />
        </span>
        <h2 id="my-checklist" className="text-lg font-extrabold text-foreground">
          체크리스트
        </h2>
      </div>

      {summary === null ? (
        <div className="space-y-3 rounded-2xl border border-dashed border-line-strong bg-secondary p-5 text-center">
          <p className="text-sm text-ink-500">아직 체크리스트를 시작하지 않았어요.</p>
          <button
            type="button"
            onClick={onOpen}
            className="inline-flex min-h-11 items-center justify-center rounded-2xl border border-brand-200 bg-primary-soft px-4 text-sm font-bold text-primary transition-colors hover:bg-brand-100"
          >
            체크리스트 시작하기
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={onOpen}
          aria-label={`${categoryName} 체크리스트 이어서 하기`}
          className="group block w-full rounded-2xl border border-border bg-secondary p-4 text-left transition-colors hover:border-brand-light hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 truncate font-extrabold text-foreground">
              {categoryName}
              {summary.reportType && (
                <span className="ml-1.5 text-sm font-bold text-ink-500">· {summary.reportType}</span>
              )}
            </p>
            <span className="inline-flex shrink-0 items-center gap-0.5 text-sm font-bold text-primary">
              이어서 하기
              <ChevronRight className="size-4" aria-hidden="true" />
            </span>
          </div>
          {summary.total > 0 ? (
            <>
              <div
                role="progressbar"
                aria-label="체크리스트 진행률"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={summary.percent}
                className="mt-3 h-2 overflow-hidden rounded-full bg-muted"
              >
                <div className="h-full rounded-full bg-primary" style={{ width: `${summary.percent}%` }} />
              </div>
              <p className="mt-2 text-sm text-ink-600 tabular-nums">
                {summary.done}/{summary.total} 완료 · {summary.percent}%
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-ink-500">신고 종류를 고르면 할 일이 보여요.</p>
          )}
          {savedAt && <p className="mt-1 text-xs text-ink-400 tabular-nums">{savedAt} 저장</p>}
        </button>
      )}
    </section>
  );
}
