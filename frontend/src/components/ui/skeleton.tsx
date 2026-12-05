import { cn } from "@/lib/utils";

/**
 * 불러오는 중임을 보여 주는 자리 표시. 연한 빛이 왼쪽에서 오른쪽으로 훑고 지나가 "지금 불러오는 중"이 분명히
 * 보인다 (SCRUM-383). 빛이 도는 동안에도 바탕색은 그대로라 글자가 들어올 때 화면이 튀지 않는다.
 * 모션 줄이기 설정에서는 빛을 내지 않고 정지한 회색 자리만 보여 준다.
 */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn(
        "relative overflow-hidden rounded-xl bg-muted",
        "motion-safe:after:absolute motion-safe:after:inset-0 motion-safe:after:animate-[skeleton-shimmer_1.4s_ease-in-out_infinite]",
        "motion-safe:after:bg-linear-to-r motion-safe:after:from-transparent motion-safe:after:via-background/80 motion-safe:after:to-transparent",
        className,
      )}
      {...props}
    />
  );
}

export { Skeleton };
