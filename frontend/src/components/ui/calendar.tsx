"use client";

import * as React from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { DayPicker, type ChevronProps } from "react-day-picker";
import { ko } from "react-day-picker/locale";

import { cn } from "@/lib/utils";

/** 이전·다음 달 버튼. 날짜 칸과 같은 크기라 320px 에서도 한 줄에 들어간다 */
const NAV_BUTTON =
  "inline-flex size-(--cell-size) items-center justify-center rounded-full text-ink-600 transition-colors hover:bg-primary-soft hover:text-primary-hover focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none disabled:opacity-40";

function CalendarChevron({ orientation, className }: ChevronProps) {
  const Icon = orientation === "left" ? ChevronLeft : orientation === "right" ? ChevronRight : ChevronDown;
  return (
    <Icon className={cn("size-5", orientation === "down" && "size-4 text-ink-400", className)} aria-hidden="true" />
  );
}

/**
 * shadcn Calendar(react-day-picker)를 이 서비스 색으로 맞춘 달력. 기본 한국어.
 * 날짜 칸은 375px 이상 44px, 더 좁으면 40px 이고 여백도 줄인다(7칸 + 여백이 320px 화면 양옆 8px 안에 들어가야 한다)
 */
function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  locale = ko,
  components,
  formatters,
  ...props
}: React.ComponentProps<typeof DayPicker>) {
  return (
    <DayPicker
      data-slot="calendar"
      showOutsideDays={showOutsideDays}
      locale={locale}
      className={cn("p-2 [--cell-size:2.5rem] min-[375px]:p-3 min-[375px]:[--cell-size:2.75rem]", className)}
      classNames={{
        root: "w-fit",
        months: "relative flex flex-col",
        month: "flex w-full flex-col gap-2",
        nav: "absolute inset-x-0 top-0 flex h-(--cell-size) items-center justify-between",
        button_previous: NAV_BUTTON,
        button_next: NAV_BUTTON,
        month_caption: "flex h-(--cell-size) items-center justify-center px-(--cell-size)",
        dropdowns: "flex items-center justify-center gap-1",
        dropdown_root:
          "relative rounded-full border border-input bg-card has-focus-visible:border-brand-light has-focus-visible:ring-[3px] has-focus-visible:ring-ring/20",
        dropdown: "absolute inset-0 cursor-pointer opacity-0",
        caption_label:
          "flex h-9 items-center gap-0.5 rounded-full pr-2 pl-3 text-base font-bold text-foreground tabular-nums select-none",
        month_grid: "w-full border-collapse",
        weekdays: "flex",
        weekday: "w-(--cell-size) pb-1 text-xs font-semibold text-ink-400 select-none",
        week: "flex w-full",
        day: "group/day relative size-(--cell-size) p-0 text-center select-none",
        day_button:
          "inline-flex size-full items-center justify-center rounded-full text-[15px] font-semibold text-foreground tabular-nums transition-colors hover:bg-primary-soft focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none",
        today: "[&>button]:text-brand [&>button]:ring-1 [&>button]:ring-brand-light/50 [&>button]:ring-inset",
        selected:
          "[&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:ring-0 [&>button]:hover:bg-primary-hover",
        outside: "[&>button]:text-ink-300",
        disabled: "[&>button]:pointer-events-none [&>button]:opacity-40",
        hidden: "invisible",
        ...classNames,
      }}
      // 월 드롭다운은 로케일대로 `3월`인데 연도는 숫자만 나와 `2027년`으로 맞춘다
      formatters={{ formatYearDropdown: (year) => `${year.getFullYear()}년`, ...formatters }}
      components={{ Chevron: CalendarChevron, ...components }}
      {...props}
    />
  );
}

export { Calendar };
