import type { ReactNode } from "react";

import { META } from "@/lib/mock/startup/data";
import { cn } from "@/lib/utils";

/**
 * 지도를 뺀 화면의 공통 틀. 본문 아래에 자료 기준과 고지 문구를 둔다.
 * 앱(웹뷰)에서는 고지 문구를 마이페이지에만 둔다(appFooter). 다른 화면은 하단 탭바 위가 어색해 숨긴다.
 */
export function PageShell({ children, appFooter = false }: { children: ReactNode; appFooter?: boolean }) {
  return (
    // 앱: 떠 있는 하단 탭바에 맨 아래 내용이 가려지지 않게 탭바만큼 더 비운다
    <main className="mx-auto w-full max-w-[1240px] flex-1 px-4 py-5 sm:px-6 sm:py-8 app:pb-[calc(var(--tabbar-space)+1.25rem)]">
      {children}
      <footer
        className={cn(
          "mt-8 space-y-1 border-t border-line pt-4 text-center text-[13px] text-ink-400",
          !appFooter && "app:hidden",
        )}
      >
        <p>
          전지적 창업시점 · 서울시 인허가({META.licenseDate}) 및 서울시 상권분석({META.commercialQuarter}) 참고 도구
        </p>
        <p>화면의 상권·진단 수치는 예시 데이터예요. 결과와 계약서 특약 분석은 투자 권유나 법률 자문이 아닙니다.</p>
      </footer>
    </main>
  );
}
