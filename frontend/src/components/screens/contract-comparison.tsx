"use client";

import { ArrowRight } from "lucide-react";

import { Reveal, useCountUp } from "@/components/motion";
import type { ContractApplication } from "@/lib/api/contracts";
import { profitRows, termChangeRows } from "@/lib/contract-apply";
import { formatMan } from "@/lib/mock/startup/calc";
import { cn } from "@/lib/utils";

const CARD_CLASS = "space-y-3 rounded-3xl border border-border bg-card p-5 shadow-sm";

/** S08 계약 반영 결과(A18). 조건 차이 → 손익 전후 → 가정과 안내 순서다 */
export function ContractComparison({ application }: { application: ContractApplication }) {
  const changes = termChangeRows(application.term_changes);
  const rows = profitRows(application);
  const { after, exit } = application;
  const withoutSales = after.monthly_profit === null || after.estimated_loss === null;

  return (
    <>
      <section className={CARD_CLASS}>
        <h2 className="font-extrabold text-foreground">내 진단 입력과 계약서 조건의 차이</h2>
        <p className="text-xs text-ink-500">확인한 조건만 반영하고, 나머지는 진단 입력 그대로예요.</p>
        {changes.length === 0 ? (
          <p className="rounded-2xl bg-secondary px-4 py-3 text-sm text-ink-600">
            진단 입력과 다른 확인 조건이 없어요.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {changes.map((change) => (
              <li key={change.key} className="space-y-1 py-3">
                <p className="text-sm font-bold text-foreground">{change.label}</p>
                <p className="text-right text-sm break-words tabular-nums">
                  <span className="sr-only">진단 입력 </span>
                  <span className="text-ink-400">{change.before}</span>
                  <ArrowRight className="mx-1 inline size-3.5 text-ink-300" aria-hidden="true" />
                  <span className="sr-only">계약서 </span>
                  <span className="font-bold text-primary">{change.after}</span>
                </p>
                {!change.affectsProfit && <p className="text-right text-xs text-ink-500">손익 계산에는 넣지 않아요</p>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={CARD_CLASS}>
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

      <section className={CARD_CLASS}>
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
              "mt-1 inline-block rounded-full px-2.5 py-0.5 text-sm font-bold",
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
