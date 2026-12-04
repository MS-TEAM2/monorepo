"use client";

import { Eye } from "lucide-react";

import { GuestPreviewNote } from "@/components/auth/guest-preview-note";
import { PageIntro } from "@/components/screens/page-intro";

const DIAGNOSE_FEATURE = "창업 진단";

/** 결과에서 받게 될 것. 미리보기 안내에 한 줄씩 보여 준다 */
const RESULT_ITEMS = ["이 자리에서 살아남을 확률", "월 손익과 손익분기 매출", "월세를 바꿨을 때의 손익 변화"] as const;

/**
 * S04 진단 입력의 로그아웃 상태 안내 (SCRUM-352).
 * 바로 예시 결과를 열지 않고, 로그인하면 무엇을 할 수 있는지와 결과 미리보기가 있다는 것을 먼저 알린다.
 * 진단 입력과 진단 생성(A09)은 로그인해야 쓰므로 여기서 서버를 부르지 않는다.
 */
export function DiagnosisGuestIntro({ onPreview }: { onPreview: () => void }) {
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PageIntro eyebrow="창업 진단" title="이 자리 진단하기" />
      <GuestPreviewNote title="로그인하면 내 자리와 비용으로 진단할 수 있어요" feature={DIAGNOSE_FEATURE}>
        위치·업종·월 비용을 입력하면 생존확률과 손익을 계산해 드려요. 로그인 없이도 아래에서 결과 화면을 미리 볼 수
        있어요.
      </GuestPreviewNote>
      <section
        aria-label="결과 페이지 미리보기 안내"
        className="space-y-4 rounded-3xl border border-border bg-card p-5 shadow-sm"
      >
        <div className="space-y-1">
          <h2 className="text-lg font-extrabold text-foreground">진단하면 이런 결과를 받아요</h2>
          <p className="text-sm text-ink-500">예시 값으로 만든 화면이에요. 내 진단 결과가 아니니 판단에 쓰지 마세요.</p>
        </div>
        <ul className="space-y-1.5 text-sm text-ink-700">
          {RESULT_ITEMS.map((text) => (
            <li key={text} className="flex items-center gap-2">
              <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
              {text}
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={onPreview}
          data-coach="diagnose-preview"
          className="flex min-h-12 w-full items-center justify-center gap-1.5 rounded-2xl border border-brand-light bg-primary-soft font-extrabold text-primary transition-colors hover:bg-brand-100"
        >
          <Eye className="size-4" aria-hidden="true" />
          결과 페이지 미리보기
        </button>
      </section>
    </div>
  );
}
