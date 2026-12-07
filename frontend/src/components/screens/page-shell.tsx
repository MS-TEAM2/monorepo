import Link from "next/link";
import type { ReactNode } from "react";

import { PageBackButton } from "@/components/layout/page-back-button";
import { META } from "@/lib/mock/startup/data";
import { cn } from "@/lib/utils";

/**
 * 지도를 뺀 화면의 공통 틀. 본문 아래에 자료 기준과 고지 문구를 둔다.
 * 앱(웹뷰)에서는 고지 문구를 마이페이지에만 둔다(appFooter). 다른 화면은 하단 탭바 위가 어색해 숨긴다.
 */
export function PageShell({
  children,
  appFooter = false,
  back,
}: {
  children: ReactNode;
  appFooter?: boolean;
  /** 글로벌 메뉴 아래의 하위 화면이면 맨 위에 뒤로 가기 버튼을 둔다. 기록이 없으면 fallbackHref 로 간다 (SCRUM-381) */
  /** action 은 뒤로 가기와 같은 줄 오른쪽에 두는 보조 행동(예: 기록에서 연 진단의 휴지통) */
  back?: { fallbackHref: string; label?: string; wide?: boolean; action?: ReactNode };
}) {
  return (
    // 앱: 떠 있는 하단 탭바에 맨 아래 내용이 가려지지 않게 탭바만큼 더 비운다
    <main className="mx-auto w-full max-w-[1240px] flex-1 px-4 py-5 sm:px-6 sm:py-8 app:pb-[calc(var(--tabbar-space)+1.25rem)]">
      {/* 본문 뒤 바탕: 상권 지도의 골목처럼 옅은 격자와 위쪽의 따뜻한 빛. 아래로 갈수록 사라져 글 읽기를 방해하지 않는다 (globals.css) */}
      <div aria-hidden="true" className="page-backdrop" />
      {back && (
        <div
          className={cn(
            "mx-auto w-full pb-1",
            back.wide ? "max-w-3xl" : "max-w-xl",
            back.action && "flex items-center justify-between gap-2",
          )}
        >
          <PageBackButton fallbackHref={back.fallbackHref} label={back.label} />
          {back.action}
        </div>
      )}
      {children}
      <footer
        className={cn(
          "mt-10 space-y-1 border-t border-line pt-4 text-[12px] leading-relaxed text-ink-400",
          !appFooter && "app:hidden",
        )}
      >
        <p>
          서울시 인허가({META.licenseDate})와 서울시 상권분석({META.commercialQuarter}) 자료를 참고해 계산해요. 진단과
          계약서 조항 분석은 투자 권유나 법률 자문이 아니에요.
        </p>
        <p>
          <Link href="/about-data" className="font-semibold text-ink-500 underline underline-offset-2">
            자료 기준과 한계 보기
          </Link>
        </p>
      </footer>
    </main>
  );
}
