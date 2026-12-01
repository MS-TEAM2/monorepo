"use client";

import { CircleHelp } from "lucide-react";
import { usePathname } from "next/navigation";

import { openCoach } from "@/components/coach/coach-events";
import { coachPageFor, type CoachPage } from "@/lib/coach-marks";

/** 지금 화면에 사용법 안내가 있으면 그 화면, 없으면 null */
export function useCoachPage(): CoachPage | null {
  return coachPageFor(usePathname());
}

/** 웹 헤더의 `사용법` 버튼. 안내가 있는 화면에서만 보이고, 누르면 그 화면의 안내 창을 다시 연다 */
export function CoachHelpButton() {
  const page = useCoachPage();
  if (!page) return null;
  return (
    <button
      type="button"
      onClick={() => openCoach(page)}
      aria-label="이 화면 사용법 보기"
      title="이 화면 사용법 보기"
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-500 transition-[color,background-color,scale] hover:bg-primary-soft hover:text-primary active:scale-95"
    >
      <CircleHelp className="size-5" aria-hidden="true" />
    </button>
  );
}
