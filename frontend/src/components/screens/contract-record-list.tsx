"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { SampleDataBadge } from "@/components/feedback/sample-data";
import { CONTRACT_ACTION_CLASS, ContractAction, ContractNotice } from "@/components/screens/contract-frame";
import { useContractRecords } from "@/components/screens/use-contract-records";
import { MascotSpinner } from "@/components/mascot";
import { Skeleton } from "@/components/ui/skeleton";
import { listContracts, type ContractListItem } from "@/lib/api/contracts";
import { categoryLabel } from "@/lib/categories";
import {
  CONTRACT_STATUS_LABELS,
  contractRecordHref,
  findProcessingContract,
  type ContractListState,
} from "@/lib/contract-records";
import { CONTRACT_RECORDS_PATH, daysLeft, formatRecordTime } from "@/lib/my-report-view";
import { contractReviewHref } from "@/lib/routes";
import { isSampleRecord } from "@/lib/sample-records";
import { cn } from "@/lib/utils";

const STATUS_TONES: Record<ContractListItem["status"], string> = {
  processing: "border border-line-strong bg-card text-ink-600",
  needs_review: "bg-primary-soft text-primary",
  confirmed: "bg-success-soft text-success-700",
  failed: "bg-destructive-soft text-destructive-700",
};

/**
 * S06 진단 없이 들어왔을 때 올리기 아래에 두는 내 계약서 검토 기록 (A32).
 * 최신 3개만 보여 주고, 더 있으면 제목 줄 오른쪽 `전체 보기`로 계약서 검토 전체(/contract/records)에 간다.
 * 마이페이지의 기록 카드와 같은 모양이다
 */
export function ContractRecordList() {
  const records = useContractRecords();
  const [now] = useState(() => new Date());
  return <ContractRecordListView {...records} now={now} />;
}

export function ContractRecordListView({
  items,
  nextCursor,
  loading,
  failure,
  now,
  retry,
}: ContractListState & {
  now: Date;
  retry: () => void;
}) {
  return (
    <section aria-labelledby="contract-records" className="space-y-3 rounded-3xl border bg-card p-5 shadow-sm">
      <div className="flex items-center gap-2">
        <h2 id="contract-records" className="text-base font-extrabold text-foreground">
          내 계약서 검토 기록
        </h2>
        {/* 다음 쪽이 있으면(3개보다 많으면) 아래 `더 보기` 대신 전체 목록 페이지로 보낸다 */}
        {nextCursor !== null && (
          <Link
            href={CONTRACT_RECORDS_PATH}
            className="-mr-2 ml-auto inline-flex min-h-11 shrink-0 items-center gap-0.5 rounded-xl px-2 text-sm font-bold text-ink-600 hover:text-primary"
          >
            전체 보기
            <ChevronRight className="size-4" aria-hidden="true" />
          </Link>
        )}
      </div>
      <p className="text-xs text-ink-500">최근순이에요. 올린 날부터 30일 동안 보관해요.</p>

      {items.length > 0 && (
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id}>
              <ContractRecordLink item={item} now={now} />
            </li>
          ))}
        </ul>
      )}

      {loading && <ContractRecordSkeleton rows={items.length === 0 ? 3 : 1} />}
      {!loading && !failure && items.length === 0 && (
        <p className="rounded-2xl border border-dashed border-line-strong bg-secondary p-4 text-center text-sm text-ink-500">
          아직 검토한 계약서가 없어요.
        </p>
      )}
      {failure && (
        <ContractNotice {...failure}>
          <ContractAction onClick={retry}>다시 불러오기</ContractAction>
        </ContractNotice>
      )}
    </section>
  );
}

/** 계약 기록 카드가 올 자리. 카드와 같은 안쪽 여백·줄 높이로 그려 내용이 들어와도 많이 밀리지 않게 한다 */
export function ContractRecordSkeleton({ rows = 3 }: { rows?: number }) {
  const bar = "bg-line-strong motion-reduce:animate-none";
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">계약 기록을 불러오는 중이에요…</span>
      <ul aria-hidden="true" className="space-y-2">
        {Array.from({ length: rows }, (_, key) => (
          <li key={key} className="flex items-center gap-2 rounded-2xl border border-border bg-secondary p-4">
            <div className="min-w-0 flex-1 space-y-1">
              {/* 제목 줄은 본문 줄 높이(1.6)를 따라 16px × 1.6 = 25.6px이다 */}
              <div className="flex h-[25.6px] items-center gap-1.5">
                <Skeleton className={cn("h-5 w-14 rounded-full", bar)} />
                <Skeleton className={cn("h-4 w-28 rounded-md", bar)} />
              </div>
              <Skeleton className={cn("h-5 w-4/5 rounded-md", bar)} />
              <Skeleton className={cn("h-4 w-1/2 rounded-md", bar)} />
            </div>
            <Skeleton className={cn("size-4 shrink-0 rounded-full", bar)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function ContractRecordLink({ item, now }: { item: ContractListItem; now: Date }) {
  const { diagnosis } = item;
  const category = diagnosis ? categoryLabel(diagnosis.category_id) : "";
  return (
    <Link
      href={contractRecordHref(item)}
      className="group flex items-center gap-2 rounded-2xl border border-border bg-secondary p-4 transition-colors hover:border-brand-light hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary"
    >
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span
            className={cn(
              "inline-flex items-center justify-center rounded-full px-2 py-0.5 text-xs font-bold",
              STATUS_TONES[item.status],
            )}
          >
            {CONTRACT_STATUS_LABELS[item.status]}
          </span>
          <span className="font-bold text-foreground">임대차 계약서{category && ` · ${category}`}</span>
          {/* 예시 데이터 표시는 목록 제목이 아니라 예시 기록 옆에만 붙인다(마이페이지와 같다, SCRUM-353) */}
          {isSampleRecord("contract", item.id) && <SampleDataBadge />}
        </span>
        <span className="block text-sm break-words text-ink-600">
          {diagnosis ? diagnosis.address : "진단 연결 없음"}
        </span>
        <span className="block text-xs text-ink-500 tabular-nums">
          {formatRecordTime(item.created_at)} · {daysLeft(item.expires_at, now)}일 뒤 삭제
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-ink-400 group-hover:text-primary" aria-hidden="true" />
    </Link>
  );
}

type Lookup = { kind: "loading" } | { kind: "found"; id: string } | { kind: "missing" };

/** A15 가 409 contract_processing 일 때 A32 에서 분석 중 계약을 찾아 이어 보게 한다 */
export function ProcessingContractNotice() {
  const [lookup, setLookup] = useState<Lookup>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    // 처리 중에는 새로 만들 수 없어 가장 최근 계약이므로 첫 쪽에서 찾는다
    listContracts({}, controller.signal).then(
      ({ items }) => {
        if (controller.signal.aborted) return;
        const found = findProcessingContract(items);
        setLookup(found ? { kind: "found", id: found.id } : { kind: "missing" });
      },
      () => {
        if (!controller.signal.aborted) setLookup({ kind: "missing" });
      },
    );
    return () => controller.abort();
  }, [attempt]);

  return (
    <ProcessingContractView
      lookup={lookup}
      onRetry={() => {
        setLookup({ kind: "loading" });
        setAttempt((count) => count + 1);
      }}
    />
  );
}

export function ProcessingContractView({ lookup, onRetry }: { lookup: Lookup; onRetry: () => void }) {
  return (
    <ContractNotice title="이미 분석 중인 계약서가 있어요" description="분석이 끝난 뒤 다시 올려 주세요.">
      {lookup.kind === "loading" && (
        <p role="status" className="flex items-center gap-1.5 text-sm text-ink-500">
          <MascotSpinner motion="tilt" />
          분석 중인 계약서를 찾는 중이에요…
        </p>
      )}
      {lookup.kind === "found" && (
        <Link href={contractReviewHref(lookup.id)} className={CONTRACT_ACTION_CLASS}>
          분석 중인 계약 보기
        </Link>
      )}
      {lookup.kind === "missing" && (
        <>
          <p className="text-sm text-ink-600">
            분석 중인 계약서를 찾지 못했어요. 그 사이 끝났다면 다시 올릴 수 있어요.
          </p>
          <ContractAction onClick={onRetry}>다시 확인하기</ContractAction>
        </>
      )}
    </ContractNotice>
  );
}
