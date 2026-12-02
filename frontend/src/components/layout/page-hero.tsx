import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type PageHeroProps = {
  /** 제목 위 작은 글자 (예: "S12 · 창업 가이드") */
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  /** 제목 아래 버튼 등 */
  children?: ReactNode;
  className?: string;
};

/** 화면 맨 위 머리말. 가이드·지원정책·빈 자리 화면이 함께 쓴다. 장식 상자 없이 글자 크기로 위계를 만든다. */
export function PageHero({ eyebrow, title, description, children, className }: PageHeroProps) {
  return (
    <section className={cn("border-b border-line pt-2 pb-6", className)}>
      {eyebrow && <p className="sr-only">{eyebrow}</p>}
      <h1 className="text-[26px] leading-tight font-extrabold tracking-[-0.03em] text-foreground sm:text-[32px]">
        {title}
      </h1>
      {description && <p className="mt-2 max-w-prose text-base leading-relaxed text-ink-500">{description}</p>}
      {children && <div className="mt-5 flex flex-wrap gap-2">{children}</div>}
    </section>
  );
}
