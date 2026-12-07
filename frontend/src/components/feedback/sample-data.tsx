import type { ReactNode } from "react";
import { FlaskConical } from "lucide-react";

import { cn } from "@/lib/utils";

export const SAMPLE_DATA_LABEL = "예시 데이터";

/** 화면이나 카드 전체가 예시 응답일 때 위에 두는 안내 */
export function SampleDataNotice({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <div
      role="note"
      data-sample-data=""
      className={cn("flex items-start gap-2 rounded-xl bg-coral-soft px-3 py-2 text-sm text-foreground", className)}
    >
      <FlaskConical className="mt-0.5 size-4 shrink-0 text-coral" aria-hidden="true" />
      <p>
        <strong className="font-bold">{SAMPLE_DATA_LABEL}</strong>
        {" · "}
        {children ?? "실제 데이터가 준비되기 전의 예시 값이에요. 판단에 쓰지 마세요."}
      </p>
    </div>
  );
}
