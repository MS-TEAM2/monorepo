import { MascotSpinner } from "@/components/mascot";
import { Skeleton } from "@/components/ui/skeleton";

/** 진단 결과를 불러오는 동안 결과 요약 카드 모양 자리를 보여 준다. 계약 화면(ContractLoading)과 맞춘다 */
export function DiagnosisLoading() {
  const bar = "bg-line-strong motion-reduce:animate-none";
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <span className="sr-only">진단 결과를 불러오고 있어요…</span>
      <div aria-hidden="true" className="space-y-4">
        <div className="rounded-3xl border border-border bg-card p-5 shadow-sm">
          <div className="flex items-start gap-3">
            <Skeleton className={`size-16 shrink-0 rounded-2xl ${bar}`} />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className={`h-4 w-1/3 ${bar}`} />
              <Skeleton className={`h-5 w-full ${bar}`} />
              <Skeleton className={`h-4 w-2/3 ${bar}`} />
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            {[0, 1].map((cell) => (
              <div key={cell} className="space-y-2 rounded-2xl bg-secondary p-3.5">
                <Skeleton className={`h-4 w-1/2 ${bar}`} />
                <Skeleton className={`h-7 w-3/4 ${bar}`} />
              </div>
            ))}
          </div>
        </div>
        <div className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-sm">
          <Skeleton className={`h-5 w-2/5 ${bar}`} />
          <Skeleton className={`h-24 w-full rounded-2xl ${bar}`} />
        </div>
      </div>
      <p aria-hidden="true" className="flex items-center justify-center gap-1.5 text-sm text-ink-500">
        <MascotSpinner motion="lights" />
        진단 결과를 불러오고 있어요…
      </p>
    </div>
  );
}
