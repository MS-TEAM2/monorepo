"use client";

import { ChevronLeft } from "lucide-react";
import { useRouter } from "next/navigation";

import { cn } from "@/lib/utils";

/**
 * 글로벌 메뉴(탭) 아래의 하위 화면 맨 위에 두는 뒤로 가기 버튼 (SCRUM-381).
 * 브라우저 기록이 있으면 바로 전 화면으로 돌아가고, 주소로 바로 열어 기록이 없으면 `fallbackHref`로 간다.
 * 앱(웹뷰)에는 뒤로 가기 버튼이 없어, 화면 안에 눈에 보이는 버튼이 있어야 돌아갈 수 있다.
 */
export function PageBackButton({
  fallbackHref,
  label = "이전",
  className,
}: {
  /** 이동할 수 있는 기록이 없을 때 가는 상위 화면 */
  fallbackHref: string;
  label?: string;
  className?: string;
}) {
  const router = useRouter();
  const goBack = () => {
    if (window.history.length > 1) router.back();
    else router.push(fallbackHref);
  };
  return (
    <button
      type="button"
      onClick={goBack}
      aria-label={label === "이전" ? "이전 화면으로 돌아가기" : `${label}(으)로 돌아가기`}
      className={cn(
        "-ml-2 inline-flex min-h-11 items-center gap-0.5 rounded-xl px-2 text-sm font-bold text-ink-600 transition-colors hover:text-primary",
        className,
      )}
    >
      <ChevronLeft className="size-5" aria-hidden="true" />
      {label}
    </button>
  );
}
