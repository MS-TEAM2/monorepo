import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * 주요 확인 버튼 줄. 긴 화면을 스크롤해도 화면 아래(웹 탭바·앱 떠 있는 탭바 바로 위)에 붙어 보인다.
 * 감싼 부모(카드·화면) 안에서만 붙으므로 그 부모가 끝나면 제자리로 돌아간다.
 * 위쪽은 바탕색으로 흐려져 뒤 내용과 겹쳐도 버튼이 또렷하다.
 * surface: 카드(p-5) 안이면 "card", 화면 바탕 위면 "page".
 */
export function StickyActions({
  children,
  surface = "card",
  className,
}: {
  children: ReactNode;
  surface?: "card" | "page";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "sticky bottom-[var(--sticky-bottom)] z-20 pt-5 pb-1",
        surface === "card"
          ? "-mx-5 bg-gradient-to-t from-card from-70% to-card/0 px-5"
          : "-mx-4 bg-gradient-to-t from-background from-70% to-background/0 px-4",
        className,
      )}
    >
      {children}
    </div>
  );
}
