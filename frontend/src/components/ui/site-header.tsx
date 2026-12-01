"use client";

import { motion, useMotionValueEvent, useReducedMotion, useScroll, useSpring } from "motion/react";
import Link from "next/link";
import { useState } from "react";

import { CoachHelpButton } from "@/components/coach/coach-help";
import { HeaderAccount } from "@/components/layout/header-account";
import { NavLinks } from "@/components/layout/nav-links";
import { Mascot } from "@/components/mascot";
import { cn } from "@/lib/utils";

export type NavigationItem = {
  href: string;
  label: string;
};

type SiteHeaderProps = {
  navigation?: readonly NavigationItem[];
};

/** 이만큼 내려가면 헤더 아래에 그림자를 깔아 본문과 떼어 놓는다 */
const SCROLLED_PX = 8;

/**
 * 공통 헤더. 왼쪽에 마스코트와 서비스 이름, 가운데에 주 메뉴(768px 이상), 오른쪽 끝에 로그인·계정 메뉴를 둔다.
 * - 맨 위에서는 바탕과 이어지는 반투명 막대이고, 내리면 그림자가 생겨 본문 위에 뜬다.
 * - 아래 가장자리의 주황 선은 지금 화면을 얼마나 읽었는지 보여 준다(긴 진단·체크리스트 화면에서 위치를 알 수 있다).
 * - 메뉴는 알약 모양 묶음이고, 지금 화면 칸의 흰 알약이 메뉴를 옮길 때 미끄러져 간다.
 * 모바일에서는 하단 탭바가 같은 메뉴를 맡으므로 헤더에는 로고와 로그인·계정 메뉴만 둔다.
 * 앱(웹뷰)에서는 헤더를 그리지 않는다.
 */
export function SiteHeader({ navigation = [] }: SiteHeaderProps) {
  const reduceMotion = useReducedMotion();
  const { scrollY, scrollYProgress } = useScroll();
  const progress = useSpring(scrollYProgress, { stiffness: 260, damping: 40, restDelta: 0.001 });
  const [scrolled, setScrolled] = useState(false);
  useMotionValueEvent(scrollY, "change", (y) => setScrolled(y > SCROLLED_PX));

  return (
    // 앱(웹뷰)에서는 지도를 화면 전체로 보이도록 헤더를 숨긴다. 계정 메뉴는 하단 탭으로 간다 (SCRUM-238)
    <header
      data-scrolled={scrolled || undefined}
      className={cn(
        "sticky top-0 z-40 border-b bg-card/85 backdrop-blur-xl backdrop-saturate-150 transition-[box-shadow,border-color,background-color] duration-300 app:hidden",
        scrolled
          ? "border-line bg-card/95 shadow-[0_1px_0_rgb(41_31_27/0.03),0_8px_24px_-12px_rgb(41_31_27/0.18)]"
          : "border-transparent",
      )}
    >
      <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-6 md:h-16 lg:px-8">
        <Link
          href="/"
          aria-label="전지적 창업시점 홈"
          className="group/brand flex min-h-11 shrink-0 items-center gap-2 rounded-xl"
        >
          {/* 마우스를 올리면 마스코트가 통 뛰어오른다 */}
          <Mascot className="size-8 transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover/brand:-translate-y-1 group-hover/brand:-rotate-6 md:size-9" />
          <span className="flex flex-col leading-none">
            <span className="text-[19px] font-extrabold tracking-[-0.04em] text-foreground md:text-xl">
              전지적 창업시점
            </span>
            <span className="mt-1 hidden text-[11px] font-semibold tracking-[-0.01em] text-ink-400 lg:block">
              서울 외식업 창업, 숫자로 먼저
            </span>
          </span>
        </Link>

        {navigation.length > 0 && (
          <nav
            aria-label="주요 메뉴"
            data-coach="nav"
            className="hidden items-center gap-0.5 rounded-full border border-line bg-secondary/70 p-1 md:flex"
          >
            <NavLinks items={navigation} />
          </nav>
        )}

        {/* 로그인·계정 메뉴는 헤더 오른쪽 끝에 따로 둔다 (SCRUM-193) */}
        <div className="flex shrink-0 items-center justify-end gap-1 md:min-w-[150px]">
          <CoachHelpButton />
          <HeaderAccount />
        </div>
      </div>

      {/* 읽은 만큼 차오르는 선. 동작 줄이기면 따라오는 움직임 없이 바로 맞춘다 */}
      <motion.div
        aria-hidden="true"
        style={{ scaleX: reduceMotion ? scrollYProgress : progress }}
        className={cn(
          "absolute inset-x-0 -bottom-px h-0.5 origin-left bg-gradient-to-r from-brand-light via-brand to-primary transition-opacity duration-300",
          scrolled ? "opacity-100" : "opacity-0",
        )}
      />
    </header>
  );
}
