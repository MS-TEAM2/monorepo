"use client";

import { ChevronDown, CircleAlert, ShieldCheck } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { SampleDataNotice } from "@/components/feedback/sample-data";
import { alertAt, notify } from "@/components/feedback/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { MascotLoader, MascotSpinner } from "@/components/mascot";
import { ERROR_COPY, toErrorKind } from "@/lib/api/errors";
import { isAuthMockMode } from "@/lib/api/mock";
import { agreeTerms, fetchTermsAgreed, isTermsOutdated, withdraw } from "@/lib/api/users";
import { loginHref } from "@/lib/auth";
import {
  consentGateView,
  forgetConsent,
  getConsentStatus,
  setConsentStatus,
  subscribeConsent,
  toggleAll,
} from "@/lib/consent";
import { getSessionStatus, getSessionToken, getSessionVersion } from "@/lib/session";
import {
  POLICY_DOCUMENTS,
  POLICY_PENDING_COPY,
  TERMS_VERSION,
  policyParagraphs,
  termsVersionLabel,
  type PolicyDocument,
} from "@/lib/terms";
import { useSessionStatus, useSessionVersion } from "@/lib/use-session";
import { cn } from "@/lib/utils";

/**
 * 로그인 직후 약관 동의 단계 (Jira SCRUM-211, 기획 M10 R8, Notion API 명세서 A28·A34·A30).
 * 로그인한 상태에서 A28 의 terms_agreed 가 false 면(신규 가입·약관 버전 변경) 닫을 수 없는 창(휴대폰 폭은 하단, 넓은 화면은 가운데)으로 동의를 받는다.
 * 동의하면 A34 를 부르고 지금 화면(로그인 전에 보던 화면)을 그대로 쓴다. 거부하면 A30 으로 계정을 지우고 로그인 화면으로 간다.
 * 동의하기 전에는 보호 화면을 그리지 않는다. 다른 API 가 403 terms_not_agreed 를 줘도 이 창을 다시 띄운다.
 */
export function ConsentGate({ children }: { children: ReactNode }) {
  const session = useSessionStatus();
  const sessionVersion = useSessionVersion();
  const pathname = usePathname() ?? "/";
  const status = useSyncExternalStore(subscribeConsent, getConsentStatus, () => "unknown" as const);

  // 계정마다 A28 로 확인한다. 탭에 남은 약관 버전만으로 다른 계정의 동의를 대신하지 않는다.
  useEffect(() => {
    if (session !== "logged_in") {
      forgetConsent();
      setConsentStatus("unknown");
      return;
    }
    if (status !== "unknown") return;
    const requestedSession = sessionVersion;
    // checking 으로 바꾸면 이 effect 가 다시 돌므로 요청을 취소하지 않고, 응답이 왔을 때 아직 로그인 상태인지 본다
    setConsentStatus("checking");
    fetchTermsAgreed()
      .then((agreed) => {
        if (
          requestedSession !== getSessionVersion() ||
          getSessionStatus() !== "logged_in" ||
          getConsentStatus() !== "checking"
        ) {
          return;
        }
        setConsentStatus(agreed ? "agreed" : "needed");
      })
      .catch((error: unknown) => {
        if (
          requestedSession !== getSessionVersion() ||
          getSessionStatus() !== "logged_in" ||
          getConsentStatus() !== "checking"
        ) {
          return;
        }
        // 401 이면 세션이 지워져 위의 로그아웃 분기로 다시 온다
        setConsentStatus(toErrorKind(error) === "unauthorized" ? "unknown" : "error");
      });
  }, [session, status, sessionVersion]);

  const view = consentGateView(session, status, pathname);

  return (
    <>
      {view.holdProtected ? (
        <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center px-4 py-16">
          {status === "needed" ? (
            <p role="status" className="text-muted-foreground">
              약관에 동의하면 이어서 볼 수 있어요.
            </p>
          ) : (
            <MascotLoader mood="thinking" message="약관 동의 여부를 확인하는 중이에요…" />
          )}
        </main>
      ) : (
        children
      )}
      <Sheet open={view.sheet}>
        <SheetContent
          side="adaptive"
          hideClose
          // 동의하거나 거부해야 끝나는 단계라 바깥 누르기·Esc 로 닫지 않는다
          onEscapeKeyDown={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          className="gap-0 overflow-y-auto"
        >
          {status === "error" ? (
            <CheckFailed onRetry={() => setConsentStatus("unknown")} />
          ) : (
            <ConsentForm key={sessionVersion} onAgreed={() => setConsentStatus("agreed")} />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function CheckFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <>
      <SheetHeader className="pr-5">
        <SheetTitle className="text-lg font-extrabold text-foreground">약관 동의 여부를 확인하지 못했어요</SheetTitle>
        <SheetDescription className="text-sm text-ink-500">
          인터넷 연결을 확인한 뒤 다시 시도해 주세요. 확인되기 전에는 진단·계약서 기능을 쓸 수 없어요.
        </SheetDescription>
      </SheetHeader>
      <div className="px-5 pb-[max(1.5rem,var(--safe-bottom))]">
        <Button type="button" size="lg" className="w-full" onClick={onRetry}>
          다시 시도
        </Button>
      </div>
    </>
  );
}

type FormError = { title: string; description: string };

function ConsentForm({ onAgreed }: { onAgreed: () => void }) {
  const router = useRouter();
  const allId = useId();
  const termsId = useId();
  const ageId = useId();
  const [checks, setChecks] = useState({ terms: false, age: false });
  const [step, setStep] = useState<"form" | "confirmDecline">("form");
  const [busy, setBusy] = useState<"agree" | "decline" | null>(null);
  const [error, setError] = useState<FormError | null>(null);
  const all = checks.terms && checks.age;
  const termsRow = useRef<HTMLDivElement>(null);
  const ageRow = useRef<HTMLDivElement>(null);

  async function agree() {
    // 빠진 필수 동의가 있으면 토스트로 알리고 그 줄로 데려간다
    if (!checks.terms) return alertAt(termsRow.current, "이용약관과 개인정보 처리방침에 동의해 주세요");
    if (!checks.age) return alertAt(ageRow.current, "만 14세 이상인지 확인해 주세요");
    const requestedSession = getSessionVersion();
    setBusy("agree");
    setError(null);
    try {
      await agreeTerms(TERMS_VERSION);
      if (requestedSession !== getSessionVersion()) return;
      onAgreed();
      notify.success("동의를 마쳤어요", { description: "이어서 서비스를 쓸 수 있어요." });
    } catch (cause) {
      if (requestedSession !== getSessionVersion()) return;
      const failure = isTermsOutdated(cause)
        ? { title: "약관이 바뀌었어요", description: "화면을 새로 고친 뒤 바뀐 약관을 확인하고 다시 동의해 주세요." }
        : ERROR_COPY[toErrorKind(cause)];
      setError(failure);
      notify.error(failure.title, { description: failure.description });
    } finally {
      setBusy(null);
    }
  }

  async function decline() {
    const requestedSession = getSessionVersion();
    setBusy("decline");
    setError(null);
    try {
      await withdraw();
      if (getSessionToken() !== null) return;
      router.replace(loginHref());
    } catch (cause) {
      if (requestedSession !== getSessionVersion()) return;
      const failure = ERROR_COPY[toErrorKind(cause)];
      setError(failure);
      notify.error(failure.title, { description: failure.description });
      setBusy(null);
    }
  }

  if (step === "confirmDecline") {
    return (
      <>
        <SheetHeader className="pr-5">
          <SheetTitle className="text-lg font-extrabold text-foreground">동의하지 않고 나갈까요?</SheetTitle>
          <SheetDescription className="text-sm text-ink-500">
            필수 항목에 동의하지 않으면 서비스를 쓸 수 없어요. 방금 만든 계정은 바로 삭제되고, 다음에 다시 로그인하면
            처음부터 동의를 받아요.
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-2 px-5 pb-[max(1.5rem,var(--safe-bottom))]">
          {error ? <FormAlert error={error} /> : null}
          <Button type="button" size="lg" className="w-full" disabled={busy !== null} onClick={() => setStep("form")}>
            다시 확인할게요
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 w-full text-destructive hover:bg-destructive-soft hover:text-destructive"
            disabled={busy !== null}
            aria-busy={busy === "decline"}
            onClick={() => void decline()}
          >
            {busy === "decline" ? "계정을 삭제하는 중…" : "동의하지 않고 나가기"}
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      <SheetHeader className="pr-5">
        <span className="inline-flex w-fit items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5 text-[12px] font-extrabold text-primary">
          <ShieldCheck className="size-3" aria-hidden="true" />
          처음 한 번만
        </span>
        <SheetTitle className="text-lg font-extrabold text-foreground">서비스 이용에 동의해 주세요</SheetTitle>
        <SheetDescription className="text-sm text-ink-500">
          진단·계약서 확인을 쓰려면 아래 필수 항목에 동의해야 해요. 동의하면 보던 화면에서 바로 이어서 쓸 수 있어요.
        </SheetDescription>
      </SheetHeader>

      <div className="flex flex-col gap-4 px-5 pb-[max(1.5rem,var(--safe-bottom))]">
        {isAuthMockMode() && <SampleDataNotice>예시 모드라 동의 기록은 이 브라우저에만 남아요.</SampleDataNotice>}

        <fieldset className="flex flex-col rounded-xl border bg-card">
          <legend className="sr-only">서비스 이용 동의</legend>
          <div className={cn("flex min-h-14 items-center gap-3 rounded-t-xl px-4 py-3", all && "bg-primary-soft")}>
            <Checkbox id={allId} checked={all} onCheckedChange={() => setChecks(toggleAll)} />
            <Label htmlFor={allId} className="text-base leading-snug font-extrabold">
              모두 동의해요
            </Label>
          </div>
          <div className="border-t" />
          <div ref={termsRow} className="flex min-h-11 items-start gap-3 rounded-xl px-4 py-3">
            <Checkbox
              id={termsId}
              checked={checks.terms}
              onCheckedChange={(value) => setChecks((prev) => ({ ...prev, terms: value === true }))}
              className="mt-0.5"
            />
            <div className="flex flex-col gap-1">
              <Label htmlFor={termsId} className="text-base leading-snug font-semibold">
                이용약관과 개인정보 처리방침에 동의해요 (필수)
              </Label>
              <p className="text-xs text-ink-500">{termsVersionLabel(TERMS_VERSION)}</p>
            </div>
          </div>
          <div className="flex flex-col px-4 pb-2 pl-11">
            {POLICY_DOCUMENTS.map((doc) => (
              <PolicyDetails key={doc.id} doc={doc} />
            ))}
          </div>
          <div ref={ageRow} className="flex min-h-11 items-start gap-3 rounded-xl px-4 py-3">
            <Checkbox
              id={ageId}
              checked={checks.age}
              onCheckedChange={(value) => setChecks((prev) => ({ ...prev, age: value === true }))}
              className="mt-0.5"
            />
            <Label htmlFor={ageId} className="text-base leading-snug font-semibold">
              만 14세 이상이에요 (필수)
            </Label>
          </div>
        </fieldset>

        {error ? <FormAlert error={error} /> : null}

        <div className="flex flex-col gap-2">
          <Button
            type="button"
            size="lg"
            // 빠진 동의가 있어도 누를 수 있다. 누르면 빠진 줄로 데려간다
            disabled={busy !== null}
            aria-disabled={!all || undefined}
            aria-busy={busy === "agree"}
            className={cn("w-full", !all && "bg-muted text-ink-400 hover:bg-muted")}
            onClick={() => void agree()}
          >
            {busy === "agree" ? (
              <>
                <MascotSpinner className="size-5" />
                저장하는 중…
              </>
            ) : (
              "동의하고 시작하기"
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 w-full text-ink-500"
            disabled={busy !== null}
            onClick={() => {
              setError(null);
              setStep("confirmDecline");
            }}
          >
            동의하지 않아요
          </Button>
        </div>
      </div>
    </>
  );
}

/** 약관 본문을 동의 창 안에서 접고 펼친다. 별도 약관 화면은 없다(기획서 S14) */
function PolicyDetails({ doc }: { doc: PolicyDocument }) {
  const paragraphs = policyParagraphs(doc.body);
  return (
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold text-ink-500 [&::-webkit-details-marker]:hidden">
        <span className="underline underline-offset-2">{doc.title} 보기</span>
        <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      {paragraphs.length > 0 ? (
        <div
          tabIndex={0}
          aria-label={`${doc.title} 본문`}
          className="mb-2 max-h-60 space-y-2 overflow-y-auto rounded-lg bg-secondary p-3 text-sm leading-relaxed text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {paragraphs.map((paragraph, index) => (
            <p key={index} className="whitespace-pre-line">
              {paragraph}
            </p>
          ))}
        </div>
      ) : (
        <p className="mb-2 rounded-lg bg-secondary p-3 text-sm text-ink-500">{POLICY_PENDING_COPY}</p>
      )}
    </details>
  );
}

function FormAlert({ error }: { error: FormError }) {
  return (
    <div role="alert" className="flex gap-2 rounded-xl border border-destructive/30 bg-card p-4">
      <CircleAlert className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
      <div className="flex flex-col gap-1">
        <p className="font-bold text-foreground">{error.title}</p>
        <p className="text-sm text-muted-foreground">{error.description}</p>
      </div>
    </div>
  );
}
