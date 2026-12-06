"use client";

import { Reveal, useCountUp } from "@/components/motion";
import type { ContractApplication } from "@/lib/api/contracts";
import { profitRows, termChangeRows } from "@/lib/contract-apply";
import { formatMan } from "@/lib/mock/startup/calc";
import { cn } from "@/lib/utils";

const CARD_CLASS = "space-y-3 rounded-3xl border border-border bg-card p-5 shadow-sm";

export type TermDiffRow = {
  key: string;
  label: string;
  mine: string;
  contract: string;
  /** 항목 이름 아래 작은 안내(예: 손익 계산에는 넣지 않아요) */
  note?: string;
  /** 계약서 값 아래 작은 글씨로 덧붙이는 설명(예: 계약 기간의 날짜 범위) */
  contractDetail?: string;
  /** 계약서 값 아래 차이 배지(예: +30만원, 같음) */
  diff?: string;
  /** 내 입력과 달라 강조할지. 기본값 true 는 실제 결과 화면처럼 차이 있는 항목만 받는 경우다 */
  changed?: boolean;
};

const DATE_PATTERN = /(\d{4}-\d{2}-\d{2}(?: ~)?)/;

/** 좁은 칸에서도 날짜가 하이픈에서 끊기거나 범위의 `~`만 혼자 줄바꿈되지 않게, 날짜(와 뒤의 `~`)를 한 덩어리로 묶는다 */
function KeepDates({ text }: { text: string }) {
  return text.split(DATE_PATTERN).map((part, index) =>
    index % 2 === 1 ? (
      <span key={index} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/**
 * 내 입력과 계약서 조건을 `항목 | 내 입력 | 계약서` 표로 보여 준다(SCRUM-308 에서 처음 만든 표, SCRUM-313 에서 공통으로 꺼냄).
 * 375px 에서도 가로 스크롤 없이 세 칸에 들어가게 열 너비를 고정하고, 긴 값은 칸 안에서 단어 단위로 줄바꿈한다
 */
export function TermDiffTable({ rows }: { rows: readonly TermDiffRow[] }) {
  return (
    <table className="w-full table-fixed border-collapse text-sm">
      <colgroup>
        <col className="w-[30%]" />
        <col className="w-[32%]" />
        <col />
      </colgroup>
      <thead>
        <tr className="border-b border-border text-left text-xs text-ink-500">
          <th scope="col" className="py-2 pr-2 font-bold">
            항목
          </th>
          <th scope="col" className="px-2 py-2 font-bold">
            내 입력
          </th>
          <th scope="col" className="py-2 pl-2 font-bold text-primary">
            계약서
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {rows.map(({ key, label, mine, contract, contractDetail, note, diff, changed = true }) => (
          <tr key={key} className="align-top">
            <th scope="row" className="py-3 pr-2 text-left font-bold text-foreground break-keep wrap-break-word">
              {label}
              {note && <span className="mt-0.5 block text-xs font-normal text-ink-500">{note}</span>}
            </th>
            <td className="px-2 py-3 text-ink-500 break-keep wrap-break-word tabular-nums">
              <KeepDates text={mine} />
            </td>
            <td
              className={cn(
                "py-3 pl-2 font-bold break-keep wrap-break-word tabular-nums",
                changed ? "text-primary" : "text-foreground",
              )}
            >
              <KeepDates text={contract} />
              {contractDetail && (
                <span className="mt-0.5 block text-xs font-normal text-ink-500">
                  <KeepDates text={contractDetail} />
                </span>
              )}
              {diff && (
                <span
                  className={cn(
                    "mt-1 flex w-fit items-center justify-center rounded-full px-2 py-0.5 text-xs font-bold",
                    changed ? "bg-warning-soft text-warning-700" : "bg-muted text-ink-500",
                  )}
                >
                  {diff}
                </span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** S08 계약 반영 결과(A18). 조건 차이 → 손익 전후 → 가정과 안내 순서다 */
export function ContractComparison({ application }: { application: ContractApplication }) {
  const changes = termChangeRows(application.term_changes);
  const rows = profitRows(application);
  const { after, exit } = application;
  const withoutSales = after.monthly_profit === null || after.estimated_loss === null;

  return (
    <>
      {/* data-coach: 계약서 사용법 안내(lib/coach-demo)가 결과 미리보기에서 차례로 짚는 자리 */}
      <section data-coach="contract-diff" className={CARD_CLASS}>
        <h2 className="font-extrabold text-foreground">내 진단 입력과 계약서 조건의 차이</h2>
        <p className="text-xs text-ink-500">확인한 조건만 반영하고, 나머지는 진단 입력 그대로예요.</p>
        {changes.length === 0 ? (
          <p className="rounded-2xl bg-secondary px-4 py-3 text-sm text-ink-600">
            진단 입력과 다른 확인 조건이 없어요.
          </p>
        ) : (
          <TermDiffTable
            rows={changes.map((change) => ({
              key: change.key,
              label: change.label,
              mine: change.before,
              contract: change.after,
              note: change.affectsProfit ? undefined : "손익 계산에는 넣지 않아요",
            }))}
          />
        )}
      </section>

      <section data-coach="contract-profit" className={CARD_CLASS}>
        <h2 className="font-extrabold text-foreground">손익 전후 변화</h2>
        <p className="text-xs text-ink-500">
          {exit.month}개월 차에 그만두고 남은 의무 기간이 {exit.obligation_months}개월일 때의 추정이에요.
        </p>
        <ul className="space-y-2.5">
          {rows.map((row, index) => (
            <Reveal as="li" key={row.label} delay={index * 100}>
              <ChangeRow {...row} delay={index * 100} />
            </Reveal>
          ))}
        </ul>
        {withoutSales && (
          <p className="rounded-2xl bg-secondary px-4 py-3 text-sm text-ink-600">
            진단에 예상 월매출이 없어 월손익과 예상 손실은 계산하지 않았어요.
          </p>
        )}
      </section>

      <section data-coach="contract-assumptions" className={CARD_CLASS}>
        <h2 className="font-extrabold text-foreground">계산 가정</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-ink-600">
          {application.assumptions.map((assumption) => (
            <li key={assumption}>{assumption}</li>
          ))}
        </ul>
        <ContractNotices />
      </section>
    </>
  );
}

/** 반영 결과에 항상 붙는 안내 (스펙 contract-apply R7·R9) */
export function ContractNotices() {
  return (
    <div className="space-y-2">
      <p className="rounded-2xl border border-warning-line bg-warning-soft px-4 py-3 text-sm font-bold text-warning-700">
        보증금을 돌려받지 못하면 손실이 더 커질 수 있어요.
      </p>
      <p className="rounded-2xl bg-secondary px-4 py-3 text-sm text-ink-600">
        계약 조건을 반영해도 생존확률은 바뀌지 않아요.
      </p>
    </div>
  );
}

/** 손익 한 줄의 전후. 값이 없으면(예상 월매출 없음) 안내를 보여 준다 */
export function ChangeRow({
  label,
  before,
  after,
  lowerIsBetter,
  delay,
}: {
  label: string;
  before: number | null;
  after: number | null;
  lowerIsBetter: boolean;
  delay: number;
}) {
  const hasValues = before !== null && after !== null;
  const diff = hasValues ? after - before : 0;
  const better = lowerIsBetter ? diff < 0 : diff > 0;
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-secondary p-4">
      <span className="min-w-0 text-base font-bold text-ink-700">{label}</span>
      {hasValues ? (
        // 금액과 차이는 한 줄로 둔다. 좁은 화면에서는 왼쪽 이름이 줄바꿈한다
        <span className="shrink-0 text-right whitespace-nowrap tabular-nums">
          <span className="sr-only">반영 전 </span>
          <span className="block text-sm text-ink-400 line-through">{formatMan(before)}</span>
          <span className="sr-only">반영 후 </span>
          <span className="block text-2xl font-extrabold text-foreground">
            <AnimatedKrw krw={after} delay={delay} />
          </span>
          <span
            className={cn(
              "mt-1 inline-flex items-center justify-center rounded-full px-2.5 py-0.5 text-sm font-bold",
              diff === 0
                ? "bg-muted text-ink-500"
                : better
                  ? "bg-success-soft text-success-700"
                  : "bg-destructive-soft text-destructive-700",
            )}
          >
            {diff === 0 ? "변화 없음" : `${formatDiff(diff)} ${better ? "좋아짐" : "나빠짐"}`}
          </span>
        </span>
      ) : (
        <span className="text-right text-base font-bold text-ink-400">예상 매출을 넣으면 보여요</span>
      )}
    </div>
  );
}

/** 1만원이 안 되는 차이는 "0만원"으로 보이지 않게 한다 */
function formatDiff(diff: number): string {
  return Math.round(diff / 10_000) === 0 ? "1만원 미만" : formatMan(diff, { showSign: true });
}

/** 금액이 0부터 올라가며 나타난다 */
function AnimatedKrw({ krw, delay }: { krw: number; delay: number }) {
  const shown = useCountUp(krw, { delay: delay + 150 });
  return <span aria-label={formatMan(krw)}>{formatMan(Math.round(shown / 10000) * 10000)}</span>;
}
