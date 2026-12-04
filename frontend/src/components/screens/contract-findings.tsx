import { CircleAlert, Info, ListChecks, Scale, TriangleAlert, type LucideIcon } from "lucide-react";

import { Reveal } from "@/components/motion";
import { ContractQuestionActions } from "@/components/screens/contract-question-actions";
import { isMockMode } from "@/lib/api/mock";
import {
  additionalCheckCards,
  articleLabel,
  findingCards,
  koreanDate,
  lawSourceHref,
  SEVERITY_LABELS,
  type AdditionalCheckCard,
  type ContractFinding,
  type ContractLawCheck,
  type FindingCard,
  type FindingSeverity,
} from "@/lib/contract-findings";
import { cn } from "@/lib/utils";

/** 중요도는 글자와 아이콘으로 알리고 색은 보조로만 쓴다 */
const SEVERITY_STYLES: Record<FindingSeverity, { icon: LucideIcon; card: string; badge: string }> = {
  high: { icon: TriangleAlert, card: "border-destructive-line", badge: "bg-destructive-soft text-destructive-700" },
  medium: { icon: CircleAlert, card: "border-warning-line", badge: "bg-warning-soft text-warning-700" },
  low: { icon: Info, card: "border-border", badge: "bg-secondary text-ink-600" },
};

/**
 * S08 올린 계약서의 위험 특약 (A16 `findings`)과 그 밖의 추가 확인 항목 (A16 `law_check`, SCRUM-267).
 * 추가 확인 항목은 R01–R08 과 섞지 않고 아래에 따로 둔다.
 */
/**
 * 계약서 없이 직접 입력한 계약(`source: "manual"`)의 특약 칸. 분석을 하지 않아 `findings` 가 비어 있다.
 * 빈 목록이 '위험 특약 없음'으로 읽히지 않게 분석하지 않았다고 알린다
 */
export function ManualContractNotice() {
  return (
    <section className="space-y-2 rounded-3xl border border-border bg-card p-5 shadow-sm">
      <h2 className="font-extrabold text-foreground">특약은 분석하지 않았어요</h2>
      <p className="text-sm text-ink-600">
        직접 입력한 계약이라 계약서 원문이 없어 위험 특약을 찾지 못했어요. 위험 특약이 없다는 뜻이 아니니, 계약서 전체를
        직접 확인하거나 계약서를 올려 검토해 보세요.
      </p>
      <FindingsDisclaimer />
    </section>
  );
}

export function ContractFindings({
  findings,
  lawCheck = null,
}: {
  findings: readonly ContractFinding[];
  lawCheck?: ContractLawCheck | null;
}) {
  const cards = findingCards(findings);
  const hasAdditional = lawCheck?.status === "ok" && lawCheck.items.length > 0;
  return (
    <>
      <section className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-sm">
        <h2 className="font-extrabold text-foreground">
          {cards.length > 0 ? `꼭 확인할 특약 ${cards.length}건` : "위험 특약 검토 결과"}
        </h2>
        <FindingsDisclaimer />
        {cards.length > 0 ? (
          <>
            {/* 추가 확인 항목의 질문은 "이 조항은"으로 시작하는 고정 문구라 원문 없는 공유 글에 넣지 않는다 */}
            <ContractQuestionActions cards={cards} sample={isMockMode()} />
            <ContractFindingList cards={cards} />
          </>
        ) : hasAdditional ? (
          <p className="text-sm text-ink-600">
            8가지 위험 특약 규칙에 해당하는 특약은 찾지 못했어요. 아래 추가 확인 항목도 함께 살펴보세요.
          </p>
        ) : (
          <p className="text-sm text-ink-600">
            자동 검토에서 찾은 항목이 없어요. 위험이 없다는 뜻은 아니니 계약서 전체를 직접 확인해 주세요.
          </p>
        )}
      </section>
      {lawCheck && <AdditionalChecks lawCheck={lawCheck} />}
    </>
  );
}

export function FindingsDisclaimer() {
  return (
    <p className="flex items-start gap-2 rounded-2xl bg-secondary p-3 text-xs text-ink-500">
      <Scale className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      법률 자문이 아닌 검토 보조예요. 환산보증금 등에 따라 적용이 달라 위법 여부는 단정하지 않아요.
    </p>
  );
}

export function ContractFindingList({ cards }: { cards: readonly FindingCard[] }) {
  return (
    <ul className="space-y-3">
      {cards.map((card, index) => (
        <ContractFindingItem key={card.id} card={card} delay={index * 80} />
      ))}
    </ul>
  );
}

function ContractFindingItem({ card, delay }: { card: FindingCard; delay: number }) {
  const { icon: Icon, card: cardClass, badge } = SEVERITY_STYLES[card.severity];
  return (
    <Reveal as="li" delay={delay} className={cn("space-y-2.5 rounded-2xl border p-4", cardClass)}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-extrabold text-foreground">{card.title}</h3>
          {card.pageNo !== null && <p className="text-xs text-ink-500">계약서 {card.pageNo}쪽</p>}
        </div>
        <span className={cn("flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold", badge)}>
          <Icon className="size-3.5" aria-hidden="true" />
          {SEVERITY_LABELS[card.severity]}
        </span>
      </div>
      <p className="rounded-xl bg-secondary px-3 py-2 text-sm whitespace-pre-line text-ink-600">“{card.evidence}”</p>
      <dl className="space-y-1.5 text-sm">
        <div>
          <dt className="text-xs font-bold text-ink-400">왜 확인해야 하나요</dt>
          <dd className="text-foreground">{card.reason}</dd>
        </div>
        {card.checkPoints.length > 0 && (
          <div>
            <dt className="text-xs font-bold text-ink-400">확인할 내용</dt>
            <dd className="text-foreground">
              <ul className={cn(card.checkPoints.length > 1 && "list-disc pl-4")}>
                {card.checkPoints.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </dd>
          </div>
        )}
        <div className="rounded-xl bg-primary-soft px-3 py-2">
          <dt className="text-xs font-bold text-primary">중개사에게 물어볼 질문</dt>
          <dd className="font-bold text-foreground">{card.question}</dd>
        </div>
        {/* 법령과 수정 제안은 서버가 줄 때만 보여 준다. 없으면 근거가 있는 것처럼 빈 칸을 두지 않는다 */}
        {card.law && <FindingLaw law={card.law} />}
        {card.suggestion && (
          <div>
            <dt className="text-xs font-bold text-ink-400">수정 제안</dt>
            <dd className="whitespace-pre-line text-foreground">{card.suggestion}</dd>
          </div>
        )}
      </dl>
    </Reveal>
  );
}

function FindingLaw({ law }: { law: NonNullable<FindingCard["law"]> }) {
  const href = lawSourceHref(law.source_url);
  const checkedOn = koreanDate(law.checked_at);
  return (
    <div>
      <dt className="text-xs font-bold text-ink-400">관련 법령</dt>
      <dd className="text-foreground">
        {law.law_name} {law.article_no}
        <span className="block text-xs text-ink-500">
          시행일 {law.effective_on}
          {checkedOn && ` · 원문 대조일 ${checkedOn}`}
        </span>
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
      </dd>
    </div>
  );
}

/** R01–R08 밖의 추가 확인 항목. `failed` 는 확인하지 못한 것이라 "항목 없음"과 다르게 알린다 */
function AdditionalChecks({ lawCheck }: { lawCheck: ContractLawCheck }) {
  const cards = lawCheck.status === "ok" ? additionalCheckCards(lawCheck.items) : [];
  return (
    <section className="space-y-3 rounded-3xl border border-border bg-card p-5 shadow-sm">
      <h2 className="font-extrabold text-foreground">
        {cards.length > 0 ? `추가 확인 항목 ${cards.length}건` : "추가 확인 항목"}
      </h2>
      {lawCheck.status === "failed" ? (
        <p className="text-sm text-ink-600">
          추가 확인 항목은 이번에 확인하지 못했어요. 위 위험 특약 결과는 그대로예요.
        </p>
      ) : cards.length === 0 ? (
        <p className="text-sm text-ink-600">추가로 확인할 조항은 찾지 못했어요. 계약서 전체는 직접 확인해 주세요.</p>
      ) : (
        <>
          <p className="flex items-start gap-2 rounded-2xl bg-secondary p-3 text-xs text-ink-500">
            <ListChecks className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            8가지 위험 특약 규칙에는 해당하지 않지만, 검색된 법령과 함께 확인해 볼 조항이에요. 표시한 조문이 이 조항에
            적용되거나 위법이라는 뜻은 아니에요.
          </p>
          <ul className="space-y-3">
            {cards.map((card, index) => (
              <AdditionalCheckItem key={card.id} card={card} delay={index * 80} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function AdditionalCheckItem({ card, delay }: { card: AdditionalCheckCard; delay: number }) {
  return (
    <Reveal as="li" delay={delay} className="space-y-2.5 rounded-2xl border border-border p-4">
      <p className="text-xs font-bold text-ink-500">계약서 {card.pageNo}쪽</p>
      <p className="rounded-xl bg-secondary px-3 py-2 text-sm break-words whitespace-pre-line text-ink-600">
        “{card.evidence}”
      </p>
      <dl className="space-y-1.5 text-sm">
        <div>
          <dt className="text-xs font-bold text-ink-400">왜 확인해야 하나요</dt>
          <dd className="text-foreground">{card.reason}</dd>
        </div>
        {card.checkPoints.length > 0 && (
          <div>
            <dt className="text-xs font-bold text-ink-400">확인할 내용</dt>
            <dd className="text-foreground">
              <ul className={cn(card.checkPoints.length > 1 && "list-disc pl-4")}>
                {card.checkPoints.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </dd>
          </div>
        )}
        <div className="rounded-xl bg-primary-soft px-3 py-2">
          <dt className="text-xs font-bold text-primary">중개사에게 물어볼 질문</dt>
          <dd className="font-bold text-foreground">{card.question}</dd>
        </div>
        <div>
          <dt className="text-xs font-bold text-ink-400">함께 검색된 법령</dt>
          <dd>
            <ul className="divide-y divide-border">
              {card.laws.map((law) => (
                <LawCitationItem key={`${law.law_name}-${law.article_no}`} law={law} />
              ))}
            </ul>
          </dd>
        </div>
      </dl>
    </Reveal>
  );
}

function LawCitationItem({ law }: { law: AdditionalCheckCard["laws"][number] }) {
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
