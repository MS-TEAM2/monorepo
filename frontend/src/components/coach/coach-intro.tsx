"use client";

import { motion, useReducedMotion } from "motion/react";
import { Mascot } from "@/components/mascot";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { CoachGuide } from "@/lib/coach-marks";

const EASE = [0.22, 1, 0.36, 1] as const;

/**
 * 화면 첫 방문에 먼저 보여 주는 안내 창. 이 화면으로 할 수 있는 일을 세 줄로 알리고, 둘러볼지 묻는다.
 * 휴대폰 폭(앱·모바일 웹)은 아래에서 올라오고 넓은 화면은 가운데에 뜬다.
 * 버튼마다 하는 일이 하나다 (SCRUM-333): 둘러보기 / 나중에(이번 방문 동안 접기, X·바깥 눌러 닫기도 같음) / 다시 보지 않기(끄기).
 * 사용법 버튼으로 직접 연 창(manual)에는 다시 보지 않기를 두지 않고, 나중에 자리에 닫기를 둔다.
 */
export function CoachIntro({
  guide,
  manual,
  onStart,
  onLater,
  onNever,
}: {
  guide: CoachGuide;
  /** 사용법 버튼으로 직접 열었는지 */
  manual: boolean;
  /** 예시로 화면을 오가며 따라 해 본다 */
  onStart: () => void;
  /** 이번에는 닫는다(X·바깥 눌러 닫기 포함) */
  onLater: () => void;
  /** 이 화면 안내를 끈다 */
  onNever: () => void;
}) {
  const reduce = useReducedMotion();

  // 창이 올라온 뒤 줄이 차례로 떠오르게 한다. 동작 줄이기면 바로 보인다
  const rise = (index: number) =>
    reduce
      ? {}
      : {
          initial: { opacity: 0, y: 10 },
          animate: { opacity: 1, y: 0 },
          transition: { delay: 0.16 + index * 0.07, duration: 0.38, ease: EASE },
        };

  return (
    <Sheet open onOpenChange={(open) => !open && onLater()}>
      <SheetContent
        side="adaptive"
        data-coach="intro"
        aria-describedby="coach-intro-desc"
        className="gap-0 p-0 pb-[max(1.25rem,var(--safe-bottom))]"
      >
        <div className="flex flex-col gap-5 px-5 pt-6">
          <div className="flex items-center gap-3 pr-10">
            <motion.div
              aria-hidden="true"
              className="shrink-0"
              animate={reduce ? undefined : { y: [0, -5, 0], rotate: [0, -4, 0] }}
              transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
            >
              <Mascot className="size-14" mood="happy" />
            </motion.div>
            <div className="min-w-0">
              <SheetTitle className="text-xl leading-tight font-extrabold tracking-[-0.02em]">{guide.title}</SheetTitle>
              <SheetDescription id="coach-intro-desc" className="mt-1 text-[15px] text-ink-500">
                예시로 직접 눌러 보며 알려 드릴게요.
              </SheetDescription>
            </div>
          </div>

          <ol className="flex flex-col gap-2.5">
            {guide.lines.map((line, index) => (
              <motion.li
                key={line}
                {...rise(index)}
                className="flex items-start gap-3 rounded-2xl border border-line bg-secondary/60 px-3.5 py-3"
              >
                <span
                  aria-hidden="true"
                  className="mt-px flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-[13px] font-extrabold text-primary"
                >
                  {index + 1}
                </span>
                <span className="text-[15px] leading-snug font-semibold text-foreground">{line}</span>
              </motion.li>
            ))}
          </ol>

          <motion.div {...rise(3)} className="flex gap-2.5">
            <button
              type="button"
              onClick={onLater}
              className="min-h-12 shrink-0 rounded-2xl border border-input bg-card px-5 font-bold text-ink-600 transition-colors hover:bg-secondary active:scale-[0.97]"
            >
              {manual ? "닫기" : "나중에"}
            </button>
            <button
              type="button"
              onClick={onStart}
              className="min-h-12 flex-1 rounded-2xl bg-primary font-extrabold text-primary-foreground shadow-float transition-[background-color,scale] hover:bg-primary-hover active:scale-[0.98]"
            >
              둘러보기
            </button>
          </motion.div>

          {!manual && (
            <motion.div {...rise(4)} className="-mt-2 flex justify-center">
              <button
                type="button"
                onClick={onNever}
                className="min-h-11 rounded-xl px-3 text-sm font-semibold text-ink-500 underline-offset-4 transition-colors hover:text-ink-700 hover:underline"
              >
                다시 보지 않기
              </button>
            </motion.div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
