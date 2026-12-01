import { NOT_ENTERED, type SummaryGroup } from "@/lib/diagnosis-summary";
import { cn } from "@/lib/utils";

/**
 * 진단 입력값 요약 목록. 진단 전 최종 확인과 결과 화면의 입력값 보기가 함께 쓴다 (SCRUM-247).
 * 휴대폰 화면에서도 모달 안에 스크롤 없이 들어가게, 묶음을 카드로 나누지 않고 한 상자에서 구분선으로 나눈다.
 * 둥근 모서리에 글자가 붙지 않게 안쪽 여백을 두고, 흰 모달 위에서 흐려 보이지 않게 묶음 제목은 브랜드색, 구분선·항목 이름은 한 단계 진한 색을 쓴다 (SCRUM-253)
 */
export function DiagnosisInputSummary({ groups, className }: { groups: SummaryGroup[]; className?: string }) {
  return (
    <div
      className={cn("divide-y divide-line-strong rounded-2xl border border-line bg-secondary px-4 py-1.5", className)}
    >
      {groups.map((group) => (
        <section key={group.title} className="py-2">
          <h3 className="mb-1 text-xs font-extrabold text-brand">{group.title}</h3>
          <dl className="space-y-1">
            {group.rows.map((row) => (
              <div
                key={row.label}
                className="flex items-baseline justify-between gap-3 text-[13px] leading-[18px] sm:text-sm sm:leading-5"
              >
                <dt className="shrink-0 text-ink-700">{row.label}</dt>
                <dd
                  className={cn(
                    "min-w-0 text-right font-bold break-keep text-foreground tabular-nums",
                    row.value === NOT_ENTERED && "font-normal text-ink-400",
                  )}
                >
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
