/**
 * S08 중개사 확인 질문의 복사·공유 (SCRUM-154).
 * 공유 글에는 조항 이름과 질문만 넣고 계약서 원문은 넣지 않는다.
 * 앱·브라우저 기능은 인자(ShareDeps)로 받아 화면 없이 시험한다.
 */

import type { BridgeRequests } from "@ax/bridge";

import { callApp, isInApp } from "@/lib/bridge";
import type { FindingCard } from "@/lib/contract-findings";

export const QUESTIONS_TITLE = "계약 전 중개사 확인 질문";

/** iOS 는 공유 시트를 닫아야 앱이 응답하므로 브리지 기본값(30초)보다 길게 기다린다 */
export const APP_SHARE_TIMEOUT_MS = 5 * 60_000;

/** 복사·공유할 글. 같은 질문은 처음 것만 넣고 화면의 조항 순서를 따른다 */
export function brokerQuestions(
  cards: readonly Pick<FindingCard, "title" | "question">[],
  {
    sample = false,
    target = [],
  }: {
    /** 예시 응답의 질문인지 */
    sample?: boolean;
    /** 머리글에 덧붙일 대상. 예시 계약서 화면만 진단의 주소·업종을 넣는다 */
    target?: readonly string[];
  } = {},
): { text: string; count: number } {
  const unique = cards.filter((card, index) => cards.findIndex((other) => other.question === card.question) === index);
  const header = [...(sample ? ["예시 데이터"] : []), QUESTIONS_TITLE, ...target].join(" · ");
  const lines = unique.map((card, index) => `${index + 1}. (${card.title}) ${card.question}`);
  return { text: [`[${header}]`, ...lines].join("\n"), count: unique.length };
}

export type ShareDeps = {
  /** 앱 웹뷰 안이면 앱의 OS 공유, 브라우저면 null */
  appShare: ((payload: BridgeRequests["share"]["payload"]) => Promise<BridgeRequests["share"]["result"]>) | null;
  /** Web Share API. 지원하지 않으면 null */
  webShare: ((data: { title: string; text: string }) => Promise<void>) | null;
  /** 클립보드를 쓸 수 없는 환경(http 주소 등)에서는 undefined */
  clipboard: { writeText(text: string): Promise<void> } | undefined;
};

/** 공유 대신 복사하게 된 이유 */
type ShareProblem = "unsupported" | "failed";

export type QuestionOutcome =
  | { kind: "shared" }
  | { kind: "cancelled" }
  /** `problem` 이 null 이면 `질문 복사`를 누른 것이다 */
  | { kind: "copied" | "manual"; problem: ShareProblem | null };

/** 클립보드에 복사한다. 막혀 있으면 직접 복사(`manual`)로 넘긴다 */
export async function copyQuestions(
  text: string,
  clipboard: ShareDeps["clipboard"],
  problem: ShareProblem | null = null,
): Promise<QuestionOutcome> {
  if (!clipboard) return { kind: "manual", problem };
  try {
    await clipboard.writeText(text);
    return { kind: "copied", problem };
  } catch {
    return { kind: "manual", problem };
  }
}

/**
 * 앱이면 앱 공유, 브라우저면 Web Share API 를 쓴다. 지원하지 않거나 실패하면 복사한다.
 * 사용자가 취소하면 복사하지 않는다. Web Share 는 누른 직후에만 열리므로 앞에 await 를 두지 않는다.
 */
export async function shareQuestions(
  text: string,
  { appShare, webShare, clipboard }: ShareDeps,
): Promise<QuestionOutcome> {
  if (appShare) {
    try {
      const { shared } = await appShare({ title: QUESTIONS_TITLE, message: text });
      return { kind: shared ? "shared" : "cancelled" };
    } catch {
      return copyQuestions(text, clipboard, "failed");
    }
  }
  if (!webShare) return copyQuestions(text, clipboard, "unsupported");
  try {
    await webShare({ title: QUESTIONS_TITLE, text });
    return { kind: "shared" };
  } catch (error) {
    if (isAbort(error)) return { kind: "cancelled" };
    return copyQuestions(text, clipboard, "failed");
  }
}

/** 지금 실행 환경의 공유 수단. 브라우저에서 이벤트를 처리할 때만 부른다 */
export function currentShareDeps(): ShareDeps {
  return {
    appShare: isInApp() ? (payload) => callApp("share", payload, { timeoutMs: APP_SHARE_TIMEOUT_MS }) : null,
    webShare: typeof navigator.share === "function" ? (data) => navigator.share(data) : null,
    clipboard: navigator.clipboard,
  };
}

export type QuestionNotice = { message: string; showText: boolean };

/**
 * 결과를 알리는 문구. 공유했거나 취소했으면 알리지 않는다.
 * Android 앱은 취소해도 공유했다고 응답해 "공유했어요"라고 말할 수 없다.
 */
export function questionNotice(outcome: QuestionOutcome, count: number): QuestionNotice | null {
  if (outcome.kind === "shared" || outcome.kind === "cancelled") return null;
  if (outcome.kind === "copied") {
    const lead = {
      unsupported: "이 환경에서는 공유를 지원하지 않아 ",
      failed: "공유하지 못해 ",
      none: "중개사에게 물어볼 ",
    }[outcome.problem ?? "none"];
    return { message: `${lead}질문 ${count}개를 복사했어요.`, showText: false };
  }
  const lead = {
    unsupported: "이 환경에서는 공유를 지원하지 않고 자동 복사도 막혀 있어요.",
    failed: "공유하지 못했고 자동 복사도 막혀 있어요.",
    none: "자동 복사가 막혀 있어요.",
  }[outcome.problem ?? "none"];
  return { message: `${lead} 아래 글을 직접 복사해 주세요.`, showText: true };
}

function isAbort(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}
