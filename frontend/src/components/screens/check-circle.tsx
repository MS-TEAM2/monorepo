import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

/** 동그란 체크 표시. 실제 입력은 감싼 label 안의 checkbox 가 맡는다 */
export function CheckCircle({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-200",
        checked ? "border-primary bg-primary text-primary-foreground" : "border-line-strong bg-card",
      )}
    >
      <Check
        className={cn("size-3.5 transition-transform duration-200", checked ? "scale-100" : "scale-0")}
        strokeWidth={3}
      />
    </span>
  );
}
