"use client";

import * as React from "react";
import { AlertDialog as AlertDialogPrimitive } from "radix-ui";

import { cn } from "@/lib/utils";

function AlertDialog(props: React.ComponentProps<typeof AlertDialogPrimitive.Root>) {
  return <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />;
}

function AlertDialogTrigger(props: React.ComponentProps<typeof AlertDialogPrimitive.Trigger>) {
  return <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />;
}

/**
 * 확인 창. 서비스 디자인(둥근 카드 rounded-3xl·48px 높이의 rounded-2xl 버튼·주황 주 버튼)에 맞춘 공통 모양이다.
 * 휴대폰에서는 화면 폭에 맞춰 작게(최대 20rem), 넓은 화면에서도 22rem 을 넘지 않는다. 열릴 때 살짝 떠오르며 커진다.
 * 내용이 길면 창 안에서 스크롤된다(제목·버튼은 그대로).
 */
function AlertDialogContent({ className, ...props }: React.ComponentProps<typeof AlertDialogPrimitive.Content>) {
  return (
    <AlertDialogPrimitive.Portal>
      <AlertDialogPrimitive.Overlay
        data-slot="alert-dialog-overlay"
        className="fixed inset-0 z-50 bg-scrim/45 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0"
      />
      <AlertDialogPrimitive.Content
        data-slot="alert-dialog-content"
        className={cn(
          "fixed top-[50%] left-[50%] z-50 flex max-h-[90dvh] w-full max-w-[min(20rem,calc(100%-2rem))] translate-x-[-50%] translate-y-[-50%] flex-col gap-4 rounded-3xl bg-card p-6 pt-7 shadow-lifted duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-90 data-[state=open]:slide-in-from-bottom-2 data-[state=open]:ease-[cubic-bezier(0.34,1.4,0.64,1)] sm:max-w-[22rem]",
          className,
        )}
        {...props}
      />
    </AlertDialogPrimitive.Portal>
  );
}

const ICON_TONE = {
  primary: "bg-primary-soft text-primary",
  warning: "bg-warning-soft text-warning-700",
  destructive: "bg-destructive-soft text-destructive",
} as const;

/** 제목 위 동그란 아이콘. 무엇을 묻는 창인지(주의·삭제 등) 한눈에 보이게 한다 */
function AlertDialogIcon({
  tone = "primary",
  className,
  ...props
}: React.ComponentProps<"div"> & { tone?: keyof typeof ICON_TONE }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "mx-auto flex size-12 items-center justify-center rounded-full [&>svg]:size-6",
        ICON_TONE[tone],
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("flex flex-col items-center gap-1.5 text-center", className)} {...props} />;
}

/** 버튼 줄. 취소(왼쪽)와 확인(오른쪽)을 같은 폭으로 나란히 둔다 */
function AlertDialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div className={cn("mt-1 grid shrink-0 grid-cols-2 gap-2 has-[>:only-child]:grid-cols-1", className)} {...props} />
  );
}

function AlertDialogTitle({ className, ...props }: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
  return (
    <AlertDialogPrimitive.Title
      className={cn("text-lg leading-snug font-extrabold tracking-tight break-keep text-foreground", className)}
      {...props}
    />
  );
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      className={cn("text-sm leading-relaxed break-keep text-ink-600", className)}
      {...props}
    />
  );
}

const DIALOG_BUTTON =
  "inline-flex min-h-12 w-full items-center justify-center gap-1.5 rounded-2xl px-3 text-[15px] font-extrabold transition-colors disabled:opacity-60";

/** 확인 버튼. 기본은 주황, 지우는 일이면 destructive(빨강) */
function AlertDialogAction({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Action> & { variant?: "default" | "destructive" }) {
  return (
    <AlertDialogPrimitive.Action
      className={cn(
        DIALOG_BUTTON,
        variant === "destructive"
          ? "bg-destructive text-white hover:bg-destructive/90"
          : "bg-primary text-primary-foreground hover:bg-primary-hover",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogCancel({ className, ...props }: React.ComponentProps<typeof AlertDialogPrimitive.Cancel>) {
  return (
    <AlertDialogPrimitive.Cancel
      className={cn(DIALOG_BUTTON, "bg-secondary text-ink-700 hover:bg-muted", className)}
      {...props}
    />
  );
}

export {
  AlertDialog,
  AlertDialogIcon,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
};
