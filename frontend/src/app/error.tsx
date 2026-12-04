"use client";

import Link from "next/link";
import { useEffect } from "react";

import { ClosedSign } from "@/components/illustrations";
import { PageHero } from "@/components/layout/page-hero";
import { Button } from "@/components/ui/button";

/**
 * 화면을 그리다 예외가 나면 Next 기본 오류 화면 대신 이 안내를 보여 준다 (SCRUM-361).
 * 헤더·탭바(루트 레이아웃)는 그대로 두고 이 칸만 바꾼다. 레이아웃 자체의 오류는 global-error 가 받는다.
 * 원인 문구는 화면에 내지 않는다(사용자에게 의미가 없고 서버 오류는 상세가 가려진다). 콘솔에만 남긴다.
 */
export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main role="alert" className="mx-auto flex w-full max-w-[1240px] flex-1 flex-col px-4 py-5 sm:px-6 sm:py-8">
      <ClosedSign className="mx-auto mt-4 mb-2 max-w-56" />
      <PageHero
        eyebrow="오류"
        title="화면을 불러오지 못했어요"
        description="잠시 문제가 생겼어요. 다시 시도해 보시고, 계속되면 홈에서 다시 시작해 주세요."
      >
        <Button variant="dark" className="min-h-11" onClick={() => retry()}>
          다시 시도
        </Button>
        <Button variant="outline" asChild className="min-h-11">
          <Link href="/">홈으로</Link>
        </Button>
      </PageHero>
    </main>
  );
}
