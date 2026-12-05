"use client";

import { CheckCircle2, CircleAlert, ListChecks, Plus, Trash2, TriangleAlert, type LucideIcon } from "lucide-react";
import { useState } from "react";

import { notify } from "@/components/feedback/toast";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { addContractClause, deleteContractClause, type ContractDetail } from "@/lib/api/contracts";
import {
  canAddClause,
  clauseFailure,
  clausePage,
  clauseSummary,
  clauseText,
  MAX_CLAUSE_LENGTH,
  MAX_USER_CLAUSES,
} from "@/lib/contract-clauses";
import {
  splitEvidence,
  VERDICT_LABELS,
  type ContractJudgments,
  type Judgment,
  type JudgmentVerdict,
} from "@/lib/contract-judgments";
import { cn } from "@/lib/utils";

/** 위험한 조항은 글자·아이콘·색을 함께 써서 구분한다. 색만으로 알리지 않는다 */
const VERDICT_STYLES: Record<JudgmentVerdict, { icon: LucideIcon; row: string; chip: string; bar: string }> = {
  caution: {
    icon: TriangleAlert,
    row: "border-destructive-line bg-destructive-soft",
    chip: "bg-destructive-700 text-destructive-soft",
    bar: "bg-destructive-700",
  },
  check: {
    icon: CircleAlert,
    row: "border-warning-line bg-warning-soft",
    chip: "bg-warning-soft text-warning-700 ring-1 ring-warning-line",
    bar: "bg-warning-700",
  },
  ok: { icon: CheckCircle2, row: "border-border bg-card", chip: "bg-secondary text-ink-600", bar: "bg-ink-200" },
};

/**
 * 읽어 낸 조항 전체를 모달로 확인하는 버튼 (A16 `judgments`, SCRUM-381).
 * 조건 확인(S07)과 결과(S08)가 함께 쓴다. 계약서에 있는 조항을 빠짐없이 읽었는지 사용자가 직접 대조하고,
 * 빠진 조항은 직접 적어 더한다. 더하거나 지우면 응답(A16)의 판정을 `onChange`로 넘겨 화면을 갱신한다.
 */
export function ContractClauseButton({
  contractId,
  judgments,
  onChange,
  className,
}: {
  contractId: string;
  judgments: ContractJudgments;
  onChange: (detail: ContractDetail) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const summary = clauseSummary(judgments);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-input bg-card px-4 text-sm font-bold text-ink-700 transition-colors hover:border-brand-light hover:text-brand",
          className,
        )}
      >
        <ListChecks className="size-4" aria-hidden="true" />
        읽어 낸 조항 {summary.total}개 모두 보기
      </button>
      <ContractClauseDialog
        open={open}
        onOpenChange={setOpen}
        contractId={contractId}
        judgments={judgments}
        onChange={onChange}
      />
    </>
  );
}

function ContractClauseDialog({
  open,
  onOpenChange,
  contractId,
  judgments,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contractId: string;
  judgments: ContractJudgments;
  onChange: (detail: ContractDetail) => void;
}) {
  const summary = clauseSummary(judgments);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const busy = adding || removing !== null;
  const text = clauseText(draft);

  const add = async () => {
    if (text === null || busy) return;
    setAdding(true);
    try {
      onChange(await addContractClause(contractId, { text }));
      setDraft("");
      setFormOpen(false);
      notify.success("조항을 추가했어요");
    } catch (error) {
      const failure = clauseFailure(error);
      notify.error(failure.title, { description: failure.description });
    } finally {
      setAdding(false);
    }
  };

  const remove = async (item: Judgment) => {
    if (busy) return;
    setRemoving(item.id);
    try {
      onChange(await deleteContractClause(contractId, item.id));
      notify.success("추가한 조항을 지웠어요");
    } catch (error) {
      const failure = clauseFailure(error);
      notify.error(failure.title, { description: failure.description });
    } finally {
      setRemoving(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* 높이를 화면의 70%로 묶고 목록만 스크롤한다. 조항 추가는 아래에 고정해 목록이 길어도 바로 닿는다 */}
      <DialogContent className="flex max-h-[min(70dvh,34rem)] flex-col gap-2.5 sm:max-w-xl">
        <DialogHeader className="gap-1">
          <DialogTitle>읽어 낸 조항 {summary.total}개</DialogTitle>
          <DialogDescription>
            계약서의 조항과 하나씩 맞춰 보세요. 빠진 조항은 아래에서 추가할 수 있어요.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <ul className="flex flex-1 flex-wrap gap-1.5 text-xs font-bold" aria-label="판정 요약">
            <SummaryChip verdict="caution" count={summary.caution} />
            <SummaryChip verdict="check" count={summary.check} />
            <SummaryChip verdict="ok" count={summary.ok} />
          </ul>
        </div>

        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {summary.total > 0 ? (
            <ol aria-label="읽어 낸 조항" className="space-y-2">
              {judgments.items.map((item, index) => (
                <ClauseRow
                  key={item.id}
                  item={item}
                  number={index + 1}
                  removing={removing === item.id}
                  disabled={busy}
                  onRemove={() => void remove(item)}
                />
              ))}
            </ol>
          ) : (
            <p className="rounded-2xl bg-secondary p-4 text-sm text-ink-600">
              읽어 낸 조항이 없어요. 계약서에 조항이 있다면 아래에서 직접 추가해 주세요.
            </p>
          )}
          <p className="mt-2 text-xs text-ink-500">
            ‘괜찮음’은 위험 신호를 찾지 못했다는 뜻이에요. 문제가 없다는 보증은 아니에요.
          </p>
        </div>

        <section aria-labelledby="clause-add-title" className="shrink-0 rounded-2xl border border-border bg-card p-3">
          <div className="flex items-center gap-2">
            <h3 id="clause-add-title" className="flex-1 text-sm font-extrabold text-foreground">
              빠진 조항이 있나요?
            </h3>
            <button
              type="button"
              aria-expanded={formOpen}
              aria-controls="clause-add-form"
              disabled={!canAddClause(judgments)}
              onClick={() => setFormOpen((value) => !value)}
              className="flex min-h-11 items-center gap-1 rounded-xl bg-primary px-3.5 text-sm font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-muted disabled:text-ink-300"
            >
              <Plus className="size-4" aria-hidden="true" />
              {formOpen ? "접기" : "직접 추가"}
            </button>
          </div>
          {formOpen && (
            <div id="clause-add-form" className="mt-2 space-y-2">
              <label htmlFor="clause-draft" className="block text-xs text-ink-500">
                계약서에 있는 글을 그대로 적어 주세요. 직접 추가한 조항은 자동 분석을 하지 않아요.
                이름·주민등록번호·계좌 번호 같은 개인정보는 적지 마세요.
              </label>
              <textarea
                id="clause-draft"
                autoFocus
                value={draft}
                maxLength={MAX_CLAUSE_LENGTH}
                rows={3}
                disabled={busy || !canAddClause(judgments)}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="예: 임차인은 퇴거 시 설치한 시설을 모두 철거한다"
                className="w-full resize-none rounded-xl border border-input bg-card p-3 text-base text-foreground placeholder:text-ink-300 disabled:opacity-60"
              />
              <div className="flex items-center gap-2">
                <p className="flex-1 text-xs text-ink-400 tabular-nums">
                  {draft.trim().length}/{MAX_CLAUSE_LENGTH} · 직접 추가 {summary.user}/{MAX_USER_CLAUSES}
                </p>
                <button
                  type="button"
                  disabled={text === null || busy || !canAddClause(judgments)}
                  onClick={() => void add()}
                  className="flex min-h-11 items-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-muted disabled:text-ink-300"
                >
                  <Plus className="size-4" aria-hidden="true" />
                  {adding ? "추가하는 중…" : "조항 추가"}
                </button>
              </div>
            </div>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}

function SummaryChip({ verdict, count }: { verdict: JudgmentVerdict; count: number }) {
  const { icon: Icon, chip } = VERDICT_STYLES[verdict];
  return (
    <li className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1", chip)}>
      <Icon className="size-3.5" aria-hidden="true" />
      {VERDICT_LABELS[verdict]} {count}
    </li>
  );
}

function ClauseRow({
  item,
  number,
  removing,
  disabled,
  onRemove,
}: {
  item: Judgment;
  number: number;
  removing: boolean;
  disabled: boolean;
  onRemove: () => void;
}) {
  const { icon: Icon, row, chip, bar } = VERDICT_STYLES[item.verdict];
  const parts = splitEvidence(item.evidence_text, item.phrase);
  const user = item.source === "user";
  return (
    <li data-verdict={item.verdict} className={cn("relative overflow-hidden rounded-2xl border py-3 pr-3 pl-4", row)}>
      <span aria-hidden="true" className={cn("absolute inset-y-0 left-0 w-1.5", bar)} />
      <div className="flex items-center gap-2">
        <span className="text-xs font-bold text-ink-500 tabular-nums">{number}</span>
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-extrabold", chip)}>
          <Icon className="size-3.5" aria-hidden="true" />
          {VERDICT_LABELS[item.verdict]}
        </span>
        {user && (
          <span className="rounded-full border border-input bg-card px-2 py-0.5 text-xs font-bold text-ink-600">
            직접 추가
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-right text-xs text-ink-500">{clausePage(item)}</span>
        {user && (
          <button
            type="button"
            disabled={disabled}
            aria-label="추가한 조항 지우기"
            onClick={onRemove}
            className="-my-1.5 -mr-1.5 flex size-11 shrink-0 items-center justify-center rounded-xl text-ink-500 hover:bg-card hover:text-destructive disabled:opacity-50"
          >
            <Trash2 className={cn("size-4", removing && "animate-pulse")} aria-hidden="true" />
          </button>
        )}
      </div>
      <p className="mt-1.5 text-sm leading-relaxed break-words text-foreground">
        {parts ? (
          <>
            {parts.before}
            <mark className="rounded bg-destructive-line/60 px-0.5 font-bold text-foreground">{parts.match}</mark>
            {parts.after}
          </>
        ) : (
          // 조항을 묶어 글이 길 수 있어 괜찮은 조항은 세 줄까지만 보인다. 짚은 구절이 있는 조항은 전부 보인다
          <span className="line-clamp-3">{item.evidence_text}</span>
        )}
      </p>
      {item.verdict !== "ok" && item.reason !== "" && <p className="mt-1.5 text-xs text-ink-600">{item.reason}</p>}
    </li>
  );
}
