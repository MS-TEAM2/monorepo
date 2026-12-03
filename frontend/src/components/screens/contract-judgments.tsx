"use client";

import { CheckCircle2, ChevronDown, CircleAlert, Copy, TriangleAlert, type LucideIcon } from "lucide-react";
import { useState } from "react";

import { notify } from "@/components/feedback/toast";
import { Reveal } from "@/components/motion";
import { ContractQuestionActions } from "@/components/screens/contract-question-actions";
import { FindingsDisclaimer } from "@/components/screens/contract-findings";
import { isMockMode } from "@/lib/api/mock";
import { articleLabel, lawSourceHref } from "@/lib/contract-findings";
import {
  judgmentView,
  plainLaws,
  splitEvidence,
  VERDICT_LABELS,
  type ContractJudgments,
  type JudgmentCard,
  type JudgmentLaw,
  type JudgmentVerdict,
  type OkItem,
} from "@/lib/contract-judgments";
import { copyQuestions } from "@/lib/contract-questions";
import { cn } from "@/lib/utils";

/** 판정은 글자와 아이콘으로 알리고 색은 보조로만 쓴다 */
const VERDICT_STYLES: Record<JudgmentVerdict, { icon: LucideIcon; card: string; chip: string }> = {
  caution: {
    icon: TriangleAlert,
    card: "border-destructive-line",
    chip: "bg-destructive-soft text-destructive-700",
  },
  check: { icon: CircleAlert, card: "border-warning-line", chip: "bg-warning-soft text-warning-700" },
  ok: { icon: CheckCircle2, card: "border-border", chip: "bg-secondary text-ink-600" },
};

/**
 * S08 올린 계약서의 특약별 판정 (A16 `judgments`, SCRUM-268).
 * 맨 위 요약으로 위험도를 한눈에 알리고, 확인이 필요한 특약만 카드로 보여 준다.
 * 괜찮음은 접어 두고, 법령은 카드 안에서 접어 둔다.
 */
export function ContractJudgmentsSection({ judgments }: { judgments: ContractJudgments }) {
  const { cards, okItems, counts } = judgmentView(judgments);
  return (
    <section className="space-y-4 rounded-3xl border border-border bg-card p-5 shadow-sm">
      <h2 className="font-extrabold text-foreground">특약 검토 결과</h2>
      <JudgmentSummary counts={counts} />
      {judgments.status === "failed" && (
        <p className="rounded-2xl bg-secondary p-3 text-xs text-ink-500">
          이번에는 근거 법령을 붙이지 못했어요. 아래 판정은 계약서 문구만 보고 정했어요.
        </p>
      )}
      {cards.length > 0 ? (
        <>
          <ContractQuestionActions cards={cards} sample={isMockMode()} />
          <ul className="space-y-3">
            {cards.map((card, index) => (
              <JudgmentCardItem key={card.id} card={card} delay={index * 80} />
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-ink-600">
          확인이 필요한 특약은 찾지 못했어요. 위험이 없다는 뜻은 아니니 계약서 전체를 직접 확인해 주세요.
        </p>
      )}
      {okItems.length > 0 && <OkList items={okItems} />}
      <FindingsDisclaimer />
    </section>
  );
}

/** "주의 N · 확인 필요 N · 괜찮음 N". 건수가 0이어도 모두 보여 줘서 위치가 바뀌지 않게 한다 */
function JudgmentSummary({ counts }: { counts: Record<JudgmentVerdict, number> }) {
  const order: JudgmentVerdict[] = ["caution", "check", "ok"];
  return (
    <ul className="flex flex-wrap gap-2" aria-label="판정 요약">
      {order.map((verdict) => {
        const { icon: Icon, chip } = VERDICT_STYLES[verdict];
        return (
          <li
            key={verdict}
            className={cn("flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-bold", chip)}
          >
            <Icon className="size-4" aria-hidden="true" />
            {VERDICT_LABELS[verdict]} {counts[verdict]}
          </li>
        );
      })}
    </ul>
  );
}

function JudgmentCardItem({ card, delay }: { card: JudgmentCard; delay: number }) {
  const { icon: Icon, card: cardClass, chip } = VERDICT_STYLES[card.verdict];
  return (
    <Reveal as="li" delay={delay} className={cn("space-y-3 rounded-2xl border p-4", cardClass)}>
      <div className="flex items-center justify-between gap-2">
        <span className={cn("flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold", chip)}>
          <Icon className="size-3.5" aria-hidden="true" />
          {VERDICT_LABELS[card.verdict]}
        </span>
        {card.pageNo !== null && <span className="text-xs text-ink-500">계약서 {card.pageNo}쪽</span>}
      </div>
      <h3 className="text-base font-extrabold break-words text-foreground">{card.title}</h3>
      <div>
        <p className="text-xs font-bold text-ink-400">내 계약서에는</p>
        <p className="mt-1 rounded-xl bg-secondary px-3 py-2 text-sm break-words whitespace-pre-line text-ink-600">
          “<EvidenceText evidence={card.evidence} phrase={card.phrase} />”
        </p>
      </div>
      <PlainLaws laws={card.laws} />
      {card.reason && (
        <div>
          <p className="text-xs font-bold text-ink-400">왜 중요해요?</p>
          <p className="text-sm text-foreground">{card.reason}</p>
        </div>
      )}
      {card.question && <QuestionBox question={card.question} />}
      {(card.checkPoints.length > 0 || card.laws.length > 0) && (
        <MoreDetails checkPoints={card.checkPoints} laws={card.laws} />
      )}
    </Reveal>
  );
}

/** 원문. 문제가 되는 구절을 찾았으면 그 부분만 강조한다. 강조는 굵기와 밑줄로도 알려 색만으로 구분하지 않는다 */
function EvidenceText({ evidence, phrase }: { evidence: string; phrase: string | null }) {
  const parts = splitEvidence(evidence, phrase);
  if (parts === null) return <>{evidence}</>;
  return (
    <>
      {parts.before}
      <mark className="rounded bg-warning-soft px-0.5 font-bold text-foreground underline decoration-warning-700 underline-offset-2">
        {parts.match}
      </mark>
      {parts.after}
    </>
  );
}

/** "법은 이렇게 정해요". 팀이 미리 쓴 쉬운 설명이 있는 근거 조문만 보여 준다 */
function PlainLaws({ laws }: { laws: readonly JudgmentLaw[] }) {
  const items = plainLaws(laws);
  if (items.length === 0) return null;
  return (
    <div>
      <p className="text-xs font-bold text-ink-400">법은 이렇게 정해요</p>
      <ul className="space-y-1">
        {items.slice(0, 2).map((item) => (
          <li key={item.text} className="text-sm text-foreground">
            {item.text}
            <span className="block text-xs text-ink-500">{item.source}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 중개사에게 물을 질문 하나와 복사 버튼. 복사가 막히면 직접 복사할 수 있게 글 상자를 보여 준다 */
function QuestionBox({ question }: { question: string }) {
  const [manual, setManual] = useState(false);
  const copy = async () => {
    const outcome = await copyQuestions(question, navigator.clipboard);
    setManual(outcome.kind === "manual");
    if (outcome.kind === "copied") notify.success("질문을 복사했어요");
  };
  return (
    <div className="rounded-xl bg-primary-soft px-3 py-2.5">
      <p className="text-xs font-bold text-primary">계약 전에 이렇게 물어보세요</p>
      <p className="mt-0.5 font-bold text-foreground">{question}</p>
      <button
        type="button"
        onClick={copy}
        className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-primary"
      >
        <Copy className="size-4" aria-hidden="true" />이 질문 복사
      </button>
      {manual && (
        <textarea
          readOnly
          value={question}
          rows={2}
          aria-label="중개사 확인 질문"
          className="mt-1 w-full rounded-xl border border-line-strong bg-card p-2 text-base text-foreground"
        />
      )}
    </div>
  );
}

/** 확인할 내용과 근거 법령. 궁금한 사람만 펼쳐 보게 접어 둔다 */
function MoreDetails({ checkPoints, laws }: { checkPoints: readonly string[]; laws: readonly JudgmentLaw[] }) {
  return (
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer items-center gap-1 text-sm font-bold text-primary">
        <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
        {laws.length > 0 ? "확인할 내용과 근거 법령 보기" : "확인할 내용 보기"}
      </summary>
      <div className="space-y-3 pb-1 text-sm">
        {checkPoints.length > 0 && (
          <div>
            <p className="text-xs font-bold text-ink-400">확인할 내용</p>
            <ul className={cn("text-foreground", checkPoints.length > 1 && "list-disc pl-4")}>
              {checkPoints.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </div>
        )}
        {laws.length > 0 && (
          <div>
            <p className="text-xs font-bold text-ink-400">근거 법령</p>
            <ul className="divide-y divide-border">
              {laws.map((law) => (
                <LawItem key={`${law.law_name}-${law.article_no}`} law={law} />
              ))}
            </ul>
            <p className="mt-1 text-xs text-ink-500">검색된 조문이며 이 특약에 적용되거나 위법이라는 뜻은 아니에요.</p>
          </div>
        )}
      </div>
    </details>
  );
}

function LawItem({ law }: { law: JudgmentLaw }) {
  const href = lawSourceHref(law.source_url);
  return (
    <li className="py-1.5 break-words text-foreground first:pt-0 last:pb-0">
      {law.law_name} {articleLabel(law.article_no)}
      {law.title && <span className="text-ink-600"> ({law.title})</span>}
      <span className="block text-xs text-ink-500">시행일 {law.effective_on}</span>
      {href && (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-11 items-center text-sm font-bold text-primary underline underline-offset-2"
        >
          법령 원문 보기
        </a>
      )}
    </li>
  );
}

/** 괜찮음으로 본 특약. 위험 신호를 찾지 못했다는 뜻이라고 함께 알린다 */
function OkList({ items }: { items: readonly OkItem[] }) {
  return (
    <details className="group rounded-2xl border border-border px-4">
      <summary className="flex min-h-12 cursor-pointer items-center gap-1.5 text-sm font-bold text-ink-700">
        <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
        이상 없어 보이는 특약 {items.length}건 보기
      </summary>
      <ul className="space-y-2 pb-3">
        {items.map((item) => (
          <li key={item.id} className="text-sm text-ink-600">
            <span className="text-xs text-ink-500">계약서 {item.pageNo}쪽</span>
            <p className="break-words whitespace-pre-line">“{item.evidence}”</p>
          </li>
        ))}
        <li className="text-xs text-ink-500">위험 신호를 찾지 못했다는 뜻이에요. 문제가 없다는 보증은 아니에요.</li>
      </ul>
    </details>
  );
}
