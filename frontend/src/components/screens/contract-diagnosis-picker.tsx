"use client";

import { useId, useState, type ReactNode } from "react";

import { SampleDataNotice } from "@/components/feedback/sample-data";
import { useDiagnosisOptions } from "@/components/screens/use-diagnosis-options";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { MascotSpinner } from "@/components/mascot";
import type { ContractDiagnosisLinkRequest } from "@/lib/api/contracts";
import type { DiagnosisListItem } from "@/lib/api/diagnoses";
import { isDiagnosisMockMode } from "@/lib/api/mock";
import { categoryLabel } from "@/lib/categories";
import type { FailureMessage } from "@/lib/contract-failure";
import { koreanDate } from "@/lib/contract-findings";
import {
  buildLinkRequest,
  isOtherCategory,
  rentLabel,
  usesSampleCostsForLiveDiagnosis,
  type DiagnosisRent,
} from "@/lib/contract-link";
import { cn } from "@/lib/utils";

const SECONDARY_CLASS =
  "flex min-h-11 w-full items-center justify-center rounded-xl border border-input bg-card px-4 text-sm font-bold text-ink-700";
const PRIMARY_CLASS =
  "flex min-h-12 w-full items-center justify-center rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50";

/** 연결에 실패한 사유. 성공했거나 화면이 다른 상태로 바뀌면 null */
export type LinkAttempt = {
  failure: FailureMessage;
  /** 고른 진단이 사라졌으면 목록을 다시 받는다 */
  reloadList?: boolean;
} | null;

type PickerProps = {
  /** 지금 연결한 진단. 처음 연결하면 null */
  currentId: string | null;
  /** 지금 연결한 진단의 업종. 모르면 null */
  currentCategoryId: string | null;
  submitting: boolean;
  onLink: (request: ContractDiagnosisLinkRequest) => Promise<LinkAttempt>;
  onStartDiagnosis: () => void;
};

/** S08 `비교할 진단 고르기`. 휴대폰 폭에서는 아래에서 올라오는 창이다 */
export function ContractDiagnosisPicker({
  open,
  onOpenChange,
  ...props
}: PickerProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    // 연결하는 동안에는 닫지 않는다
    <Sheet open={open} onOpenChange={(next) => (next || !props.submitting) && onOpenChange(next)}>
      {/* 아래에 확인 영역이 붙어 목록이 좁아지지 않게 휴대폰 폭에서는 창을 더 높게 연다 */}
      <SheetContent side="adaptive" className="max-h-[92dvh] gap-0 overflow-hidden">
        <SheetHeader>
          <SheetTitle className="text-lg font-extrabold text-foreground">비교할 진단 고르기</SheetTitle>
          <SheetDescription className="text-sm text-ink-500">
            계약서의 주소는 개인정보 가리기에서 지워져요. 같은 자리의 진단을 직접 골라 주세요.
          </SheetDescription>
        </SheetHeader>
        {/* 닫으면 창의 내용이 사라져 선택·확인·목록이 처음 상태로 돌아간다 */}
        <PickerBody {...props} />
      </SheetContent>
    </Sheet>
  );
}

function PickerBody(props: PickerProps) {
  /** 고른 진단이 사라지면 올려서 목록을 처음부터 다시 받는다 */
  const [listVersion, setListVersion] = useState(0);
  const [selected, setSelected] = useState<DiagnosisListItem | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [failure, setFailure] = useState<FailureMessage | null>(null);

  const submit = async () => {
    const request = buildLinkRequest(selected?.id ?? null, props.currentId, confirmed);
    if (!request) return;
    setFailure(null);
    const attempt = await props.onLink(request);
    if (!attempt) return;
    setFailure(attempt.failure);
    if (attempt.reloadList) {
      setSelected(null);
      setConfirmed(false);
      setListVersion((version) => version + 1);
    }
  };

  return (
    <PickerList
      key={listVersion}
      {...props}
      selected={selected}
      onSelect={(item) => {
        // 같은 자리 확인은 고른 진단마다 다시 받는다
        setSelected(item);
        setConfirmed(false);
        setFailure(null);
      }}
      confirm={{ confirmed, failure, onConfirmedChange: setConfirmed, onSubmit: submit }}
    />
  );
}

function PickerList({
  currentId,
  currentCategoryId,
  submitting,
  onStartDiagnosis,
  selected,
  onSelect,
  confirm,
}: PickerProps & {
  selected: DiagnosisListItem | null;
  onSelect: (item: DiagnosisListItem) => void;
  confirm: Pick<Parameters<typeof LinkConfirm>[0], "confirmed" | "failure" | "onConfirmedChange" | "onSubmit">;
}) {
  const { items, rents, nextCursor, loading, failure, loadMore, retry } = useDiagnosisOptions();
  // 연결한 진단의 상세를 못 불러왔으면 목록에 있는 업종을 쓴다
  const categoryId = currentCategoryId ?? items.find((item) => item.id === currentId)?.category_id ?? null;
  const empty = !loading && !failure && items.length === 0;
  const onlyCurrent = !loading && nextCursor === null && items.length === 1 && items[0]?.id === currentId;

  return (
    <>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 pb-4">
        {isDiagnosisMockMode() && <SampleDataNotice>예시 진단 목록이에요.</SampleDataNotice>}
        {usesSampleCostsForLiveDiagnosis() && (
          <SampleDataNotice>
            계약은 예시예요. 어느 진단을 골라도 비교 숫자는 그 진단의 비용이 아니라 예시 비용이에요.
          </SampleDataNotice>
        )}
        <DiagnosisOptions
          items={items}
          rents={rents}
          currentId={currentId}
          currentCategoryId={categoryId}
          selectedId={selected?.id ?? null}
          disabled={submitting}
          onSelect={onSelect}
        />
        {loading && <DiagnosisOptionsSkeleton rows={items.length === 0 ? 3 : 1} />}
        {failure && (
          <div role="alert" className="space-y-2 rounded-2xl border border-warning-line bg-warning-soft p-4">
            <p className="text-sm font-bold text-warning-700">{failure.title}</p>
            <p className="text-sm text-ink-600">{failure.description}</p>
            <button type="button" onClick={retry} className={SECONDARY_CLASS}>
              다시 불러오기
            </button>
          </div>
        )}
        {empty && <NoDiagnosis onStartDiagnosis={onStartDiagnosis} />}
        {!loading && !failure && nextCursor !== null && (
          <button type="button" onClick={loadMore} className={SECONDARY_CLASS}>
            이전 진단 더 보기
          </button>
        )}
        {onlyCurrent && <p className="text-sm text-ink-500">바꿀 수 있는 다른 진단이 없어요.</p>}
      </div>
      {empty ? null : (
        <LinkConfirm
          currentId={currentId}
          currentCategoryId={categoryId}
          selected={selected}
          submitting={submitting}
          {...confirm}
        />
      )}
    </>
  );
}

export function NoDiagnosis({ onStartDiagnosis }: { onStartDiagnosis: () => void }) {
  return (
    <div className="space-y-3 rounded-2xl border border-border bg-secondary p-4">
      <p className="text-sm font-bold text-foreground">연결할 진단 기록이 없어요</p>
      <p className="text-sm text-ink-600">
        진단을 마쳐도 자동으로 연결하지 않아요. 진단한 뒤 이 계약을 다시 열어 연결해 주세요.
      </p>
      <button type="button" onClick={onStartDiagnosis} className={PRIMARY_CLASS}>
        진단 먼저 하기
      </button>
    </div>
  );
}

/** 내 진단 기록(A10 최신순): 주소, 업종, 진단일, 입력 월세 */
export function DiagnosisOptions({
  items,
  rents,
  currentId,
  currentCategoryId,
  selectedId,
  disabled = false,
  onSelect,
}: {
  items: readonly DiagnosisListItem[];
  rents: Readonly<Record<string, DiagnosisRent | null>>;
  currentId: string | null;
  currentCategoryId: string | null;
  selectedId: string | null;
  disabled?: boolean;
  onSelect: (item: DiagnosisListItem) => void;
}) {
  const name = useId();
  if (items.length === 0) return null;
  return (
    <ul className="space-y-2" aria-label="내 진단 기록">
      {items.map((item) => {
        const current = item.id === currentId;
        const rent = rents[item.id];
        return (
          <li key={item.id}>
            <label
              className={cn(
                "flex items-start gap-3 rounded-2xl border border-border p-4",
                current ? "bg-muted" : "cursor-pointer bg-secondary",
                selectedId === item.id && "border-primary bg-primary-soft",
              )}
            >
              <input
                type="radio"
                name={name}
                value={item.id}
                checked={selectedId === item.id}
                disabled={current || disabled}
                onChange={() => onSelect(item)}
                className="mt-0.5 size-5 shrink-0 accent-primary"
              />
              <span className="min-w-0 space-y-1">
                <span className="block text-sm font-bold break-words text-foreground">{item.address}</span>
                <span className="block text-xs text-ink-500 tabular-nums">
                  {categoryLabel(item.category_id)} · 진단일 {koreanDate(item.created_at) ?? "-"}
                </span>
                {/* 월세를 불러오지 못한 항목은 월세만 뺀다 */}
                {rent !== null && (
                  <span className="block text-xs text-ink-600 tabular-nums">
                    {rent === undefined ? (
                      <>
                        <Skeleton className="h-3 w-24 rounded-sm" aria-hidden="true" />
                        <span className="sr-only">입력 월세를 확인하는 중이에요</span>
                      </>
                    ) : (
                      rentLabel(rent)
                    )}
                  </span>
                )}
                {current && <Badge className="bg-card text-ink-600">지금 연결한 진단</Badge>}
                {!current && isOtherCategory(currentCategoryId, item.category_id) && (
                  <Badge className="bg-warning-soft text-warning-700">다른 업종 진단</Badge>
                )}
              </span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

/** 진단 기록 카드가 올 자리. 주소·업종 줄·입력 월세 줄을 실제 카드와 같은 높이로 그린다 */
export function DiagnosisOptionsSkeleton({ rows = 3 }: { rows?: number }) {
  const bar = "bg-line-strong motion-reduce:animate-none";
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">진단 기록을 불러오는 중이에요…</span>
      <ul aria-hidden="true" className="space-y-2">
        {Array.from({ length: rows }, (_, key) => (
          <li key={key} className="flex items-start gap-3 rounded-2xl border border-border bg-secondary p-4">
            <Skeleton className={cn("mt-0.5 size-5 shrink-0 rounded-full", bar)} />
            <div className="min-w-0 flex-1 space-y-1">
              <Skeleton className={cn("h-5 w-4/5 rounded-md", bar)} />
              <Skeleton className={cn("h-4 w-1/2 rounded-md", bar)} />
              <Skeleton className={cn("h-4 w-1/3 rounded-md", bar)} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Badge({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span
      className={cn("inline-flex items-center justify-center rounded-full px-2 py-0.5 text-xs font-bold", className)}
    >
      {children}
    </span>
  );
}

/** 고른 진단이 같은 자리임을 확인해야 연결한다 */
export function LinkConfirm({
  currentId,
  currentCategoryId,
  selected,
  confirmed,
  submitting,
  failure,
  onConfirmedChange,
  onSubmit,
}: {
  currentId: string | null;
  currentCategoryId: string | null;
  selected: DiagnosisListItem | null;
  confirmed: boolean;
  submitting: boolean;
  failure: FailureMessage | null;
  onConfirmedChange: (confirmed: boolean) => void;
  onSubmit: () => void;
}) {
  const checkId = useId();
  const changing = currentId !== null;
  const ready = buildLinkRequest(selected?.id ?? null, currentId, confirmed) !== null;
  return (
    <div className="space-y-2 border-t border-border px-5 pt-3 pb-4">
      {failure && (
        <p role="alert" className="rounded-2xl border border-warning-line bg-warning-soft p-3 text-sm text-ink-600">
          <strong className="block text-warning-700">{failure.title}</strong>
          {failure.description}
        </p>
      )}
      {changing &&
        selected &&
        currentCategoryId !== null &&
        isOtherCategory(currentCategoryId, selected.category_id) && (
          <p role="status" className="rounded-2xl border border-warning-line bg-warning-soft p-3 text-sm text-ink-600">
            <strong className="block text-warning-700">다른 업종 진단이에요</strong>
            {`${categoryLabel(currentCategoryId)} → ${categoryLabel(selected.category_id)}. 바꾸면 비교 기준이 달라져요.`}
          </p>
        )}
      <div className="flex min-h-11 items-center gap-3">
        <Checkbox
          id={checkId}
          checked={confirmed}
          disabled={!selected || submitting}
          onCheckedChange={(value) => onConfirmedChange(value === true)}
        />
        <Label htmlFor={checkId} className="min-h-11 flex-1 text-base leading-snug font-semibold">
          같은 자리의 계약서입니다
        </Label>
      </div>
      <button type="button" onClick={onSubmit} disabled={!ready || submitting} className={PRIMARY_CLASS}>
        {submitting ? (
          <span className="inline-flex items-center gap-1.5">
            <MascotSpinner className="size-5" />
            연결하는 중이에요…
          </span>
        ) : changing ? (
          "이 진단으로 바꾸기"
        ) : (
          "이 진단과 연결하기"
        )}
      </button>
    </div>
  );
}
