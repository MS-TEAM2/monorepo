"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useRequireLogin } from "@/components/auth/login-required";
import { useTabNav } from "@/components/layout/use-tab-nav";
import { isNavActive, type NavItem } from "@/lib/navigation";
import { cn } from "@/lib/utils";

type NavLinksProps = {
  items: readonly Pick<NavItem, "href" | "label">[];
};

/**
 * 헤더 메뉴 링크. 알약 묶음(site-header) 안에 두고, 지금 화면 칸에는 흰 알약을 깔아 주황 글자로 강조한다.
 * 메뉴를 옮기면 흰 알약이 다음 칸으로 미끄러진다. 현재 화면에는 aria-current="page"를 붙인다.
 */
export function NavLinks({ items }: NavLinksProps) {
  const pathname = usePathname() ?? "/";
  const { prompt } = useRequireLogin();
  const { hrefFor, markNavigation } = useTabNav();

  return (
    <>
      {items.map((item) => {
        const active = isNavActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={hrefFor(item.href)}
            aria-current={active ? "page" : undefined}
            onClick={(event) => {
              // 로그아웃 상태로 보호 화면을 누르면 이동 대신 로그인 필요 안내 창을 띄운다
              if (prompt(item.href)) event.preventDefault();
              else markNavigation(item.href);
            }}
            className={cn(
              "relative inline-flex min-h-10 items-center rounded-full px-3.5 text-[15px] font-bold whitespace-nowrap transition-colors lg:px-4 lg:text-base",
              active ? "text-primary" : "text-ink-600 hover:text-foreground",
            )}
          >
            {active && (
              <motion.span
                layoutId="header-nav-pill"
                transition={{ type: "spring", stiffness: 520, damping: 40 }}
                aria-hidden="true"
                className="absolute inset-0 rounded-full bg-card shadow-[0_1px_2px_rgb(41_31_27/0.08),0_2px_8px_-2px_rgb(41_31_27/0.12)]"
              />
            )}
            <span className="relative">{item.label}</span>
          </Link>
        );
      })}
    </>
  );
}
