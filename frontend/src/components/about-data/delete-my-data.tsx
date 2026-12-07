"use client";

import { CircleCheck, Hourglass } from "lucide-react";

import type { DeletionOutcome } from "@/lib/api/users";

/** 지우는 자료 (스펙 specs/session-privacy R3). 확인 문구와 화면에 같은 목록을 쓴다 */
export const DELETION_TARGETS = [
  "진단과 손익 계산",
  "계약서 분석 결과(조건·근거·위험 조항)",
  "남아 있는 계약서 원본과 글자 인식 보관분",
  "저장한 자리",
] as const;

/** 삭제 결과 표시. 로그인은 유지된다 (R6) */
export function DeletionResult({ outcome }: { outcome: DeletionOutcome }) {
  const done = outcome === "done";
  const Icon = done ? CircleCheck : Hourglass;
  return (
    <div role="status" className="flex gap-2 rounded-2xl border border-border bg-secondary p-4">
      <Icon className="mt-0.5 size-4 shrink-0 text-success-500" aria-hidden="true" />
      <div className="space-y-0.5">
        <p className="text-sm font-bold text-success-500">{done ? "내 데이터를 모두 삭제했어요" : "삭제 처리 중"}</p>
        <p className="text-sm text-ink-500">
          {done
            ? "이제 이전 자료는 볼 수 없어요. 로그인은 그대로예요."
            : "지금부터 이전 자료는 볼 수 없어요. 남은 원본 정리는 자동으로 이어서 해요. 로그인은 그대로예요."}
        </p>
      </div>
    </div>
  );
}
