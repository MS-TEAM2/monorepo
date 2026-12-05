"use client";

import { Copy, Share2 } from "lucide-react";
import { useState } from "react";

import { notify } from "@/components/feedback/toast";
import type { FindingCard } from "@/lib/contract-findings";
import {
  brokerQuestions,
  copyQuestions,
  currentShareDeps,
  questionNotice,
  shareQuestions,
  type QuestionNotice,
} from "@/lib/contract-questions";

/** S08 중개사 확인 질문의 `질문 전체 복사`·`공유` 버튼과 결과 안내 */
export function ContractQuestionActions({
  cards,
  sample,
  target,
}: {
  cards: readonly FindingCard[];
  sample: boolean;
  target?: readonly string[];
}) {
  const [notice, setNoticeState] = useState<QuestionNotice | null>(null);
  // 복사했으면 토스트로 알린다. 복사가 막혀 직접 복사해야 하면 안내와 글 상자를 화면에 남긴다
  const setNotice = (next: QuestionNotice | null) => {
    setNoticeState(next?.showText ? next : null);
    if (next && !next.showText) notify.success(next.message.replace(/\.$/, ""));
  };
  const [sharing, setSharing] = useState(false);
  const { text, count } = brokerQuestions(cards, { sample, target });

  const copy = async () => {
    setNotice(questionNotice(await copyQuestions(text, navigator.clipboard), count));
  };
  // 공유 시트가 열린 동안 다시 부르면 브라우저가 오류를 내므로 버튼을 잠근다
  const share = async () => {
    setNotice(null);
    setSharing(true);
    try {
      setNotice(questionNotice(await shareQuestions(text, currentShareDeps()), count));
    } finally {
      setSharing(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={copy}
          className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-primary px-3 text-sm font-bold text-primary-foreground hover:bg-primary-hover"
        >
          <Copy className="size-4" aria-hidden="true" />
          질문 전체 복사
        </button>
        <button
          type="button"
          onClick={share}
          disabled={sharing}
          className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-input bg-card px-3 text-sm font-bold text-ink-700 hover:border-brand-light hover:text-brand disabled:opacity-60"
        >
          <Share2 className="size-4" aria-hidden="true" />
          공유
        </button>
      </div>
      {notice && (
        <p
          role="status"
          className="rounded-2xl border border-warning-line bg-warning-soft px-4 py-3 text-sm font-bold text-warning-700"
        >
          {notice.message}
        </p>
      )}
      {notice?.showText && (
        <textarea
          readOnly
          value={text}
          rows={5}
          aria-label="중개사 확인 질문"
          className="w-full rounded-2xl border border-line-strong bg-secondary p-3 text-base text-foreground"
        />
      )}
    </div>
  );
}
