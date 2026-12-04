"use client";

/**
 * 공통 토스트(화면 아래 가운데에 잠깐 뜨는 알림)와 "고쳐야 할 곳으로 데려가기".
 * 어디서든 같은 모양·같은 자리로 띄우도록 sonner 를 직접 부르지 않고 여기 함수만 쓴다.
 * 자리는 components/ui/sonner.tsx 의 <Toaster /> (layout 에 한 번) 가 정한다.
 *
 * - notify.success: 저장·삭제·복사처럼 눌러서 끝난 일을 알린다.
 * - notify.error: 요청이 실패했거나 지금은 할 수 없는 일을 알린다.
 * - notify.info: 성공·실패가 아닌 안내.
 * - alertAt: 체크·입력이 빠졌을 때. 오류 토스트를 띄우고 그 칸으로 스크롤해 잠깐 흔든다.
 */
import { CircleAlert, CircleCheck, Info } from "lucide-react";
import { toast } from "sonner";

import { haptic } from "@/lib/native";

export type ToastKind = "success" | "error" | "info";

export type NotifyOptions = {
  /** 제목 아래 덧붙이는 한 줄 설명. 버튼 모양을 보여 줄 때처럼 아이콘을 섞을 수 있다 */
  description?: React.ReactNode;
  /** 같은 id 는 하나만 보인다. 기본은 종류+문구라 같은 알림을 연달아 눌러도 쌓이지 않는다 */
  id?: string;
};

const DURATION_MS: Record<ToastKind, number> = { success: 2200, info: 2600, error: 3200 };

const ICONS = {
  success: <CircleCheck className="size-5 shrink-0 text-success-500" aria-hidden="true" />,
  error: <CircleAlert className="size-5 shrink-0 text-destructive-line" aria-hidden="true" />,
  info: <Info className="size-5 shrink-0 text-brand-300" aria-hidden="true" />,
} satisfies Record<ToastKind, React.ReactNode>;

/** 토스트 한 장. 어두운 알약 모양이라 밝은 화면 어디에 떠도 잘 보인다 */
export function ToastCard({
  kind,
  title,
  description,
}: {
  kind: ToastKind;
  title: string;
  description?: React.ReactNode;
}) {
  return (
    <div
      // 오류는 바로 읽어 주고, 나머지는 읽던 것을 끊지 않는다
      role={kind === "error" ? "alert" : "status"}
      className="mx-auto flex w-fit max-w-full items-center gap-2.5 rounded-2xl bg-foreground/95 px-4 py-3 font-sans text-background shadow-lifted"
    >
      {ICONS[kind]}
      <div className="min-w-0">
        <p className="text-[15px] leading-snug font-bold break-keep">{title}</p>
        {description && <p className="mt-0.5 text-[13px] leading-snug break-keep opacity-75">{description}</p>}
      </div>
    </div>
  );
}

function show(kind: ToastKind, title: string, options: NotifyOptions = {}) {
  toast.custom(() => <ToastCard kind={kind} title={title} description={options.description} />, {
    id: options.id ?? `${kind}:${title}`,
    duration: DURATION_MS[kind],
  });
}

export const notify = {
  success: (title: string, options?: NotifyOptions) => show("success", title, options),
  error: (title: string, options?: NotifyOptions) => show("error", title, options),
  info: (title: string, options?: NotifyOptions) => show("info", title, options),
};

/** 흔들림 표시를 붙여 두는 시간. globals.css 의 [data-attention] 애니메이션 길이와 맞춘다 */
const ATTENTION_MS = 900;

/**
 * 고쳐야 할 칸으로 데려간다. 오류 토스트를 띄우고, 칸을 화면 가운데로 부드럽게 스크롤하고,
 * 키보드·스크린리더 사용자를 위해 포커스를 옮기며, 잠깐 흔들어 어디인지 보여 준다. target 이 없으면 토스트만 띄운다.
 */
export function alertAt(target: Element | null | undefined, title: string, options?: NotifyOptions): void {
  notify.error(title, options);
  haptic("warning");
  if (!(target instanceof HTMLElement)) return;
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
  focusWithin(target);
  // 연달아 눌러도 다시 흔들리게 속성을 지웠다가 다음 프레임에 붙인다
  target.removeAttribute("data-attention");
  requestAnimationFrame(() => {
    target.setAttribute("data-attention", "");
    window.setTimeout(() => target.removeAttribute("data-attention"), ATTENTION_MS);
  });
}

/** 칸 안의 첫 체크·버튼(없으면 칸 자체)에 스크롤 없이 포커스를 준다. 휴대폰 키보드가 튀어나오지 않게 글 입력 칸은 고르지 않는다 */
function focusWithin(target: HTMLElement) {
  const control = target.querySelector<HTMLElement>(
    'input[type="checkbox"]:not(:disabled), [role="checkbox"], button:not(:disabled)',
  );
  const next = control ?? target;
  if (next === target && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  next.focus({ preventScroll: true });
}
