import { cn } from "@/lib/utils";

/**
 * 여러 단계 화면의 진행 표시. 진단 입력·창업 가이드·계약서 검토가 함께 쓴다.
 * 스크롤해도 지금 몇 단계인지 보이게 화면 위(웹 헤더·앱 메뉴 버튼 바로 아래)에 붙는다.
 */
export function StepProgress({ labels, step }: { labels: readonly string[]; step: number }) {
  return (
    <ol
      data-coach="steps"
      className="sticky top-[var(--sticky-top)] z-20 -mx-2 grid gap-1.5 rounded-2xl border border-border/70 bg-background/95 px-3 pt-2.5 pb-2 shadow-sm"
      style={{ gridTemplateColumns: `repeat(${labels.length}, minmax(0, 1fr))` }}
      aria-label={`${labels.length}단계 중 ${step + 1}단계`}
    >
      {labels.map((label, index) => (
        <li key={label} className="space-y-1" aria-current={index === step ? "step" : undefined}>
          <span
            aria-hidden="true"
            className={cn(
              "block h-1.5 origin-left rounded-full transition-[background-color,scale] duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)]",
              index <= step ? "bg-primary" : "bg-muted",
              index === step && "motion-safe:animate-[step-pop_0.5s_cubic-bezier(0.34,1.56,0.64,1)]",
            )}
          />
          <span className={cn("block text-xs font-bold", index === step ? "text-primary" : "text-ink-400")}>
            {index + 1}. {label}
          </span>
        </li>
      ))}
    </ol>
  );
}
