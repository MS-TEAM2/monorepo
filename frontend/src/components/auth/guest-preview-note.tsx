"use client";

import { LockKeyhole } from "lucide-react";
import type { ReactNode } from "react";

import { useRequireLogin } from "@/components/auth/login-required";

/**
 * 로그인 없이 여는 예시 화면(SCRUM-325)에서 로그인하면 무엇을 할 수 있는지 알리는 안내.
 * 로그인하면 지금 화면으로 돌아온다(R4).
 */
export function GuestPreviewNote({
  title,
  children,
  feature,
}: {
  title: string;
  children?: ReactNode;
  /** 로그인 창 제목에 쓸 기능 이름. 예: "계약서 올리기" */
  feature?: string;
}) {
  const { openLogin } = useRequireLogin();
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-3 rounded-2xl border border-brand-200 bg-primary-soft p-4 sm:flex-row sm:items-center"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <LockKeyhole className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <div className="space-y-0.5 text-sm">
          <p className="font-extrabold text-foreground">{title}</p>
          {children && <p className="text-ink-600">{children}</p>}
        </div>
      </div>
      <button
        type="button"
        onClick={() => openLogin(undefined, feature)}
        className="min-h-11 shrink-0 rounded-xl bg-primary px-4 text-sm font-extrabold text-primary-foreground transition-colors hover:bg-primary-hover"
      >
        로그인하기
      </button>
    </section>
  );
}
