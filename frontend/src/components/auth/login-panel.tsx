"use client";

import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useSyncExternalStore } from "react";

import { SocialLoginButton } from "@/components/auth/social-login-button";
import { SampleDataNotice } from "@/components/feedback/sample-data";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { completeLogin, prepareLogin } from "@/lib/api/auth";
import { isMockMode } from "@/lib/api/mock";
import { callApp, getAppInfo, isInApp } from "@/lib/bridge";
import { LOGIN_ERROR_COPY, parseCallbackQuery, type LoginError, type LoginProvider } from "@/lib/auth";
import { takeLoginReturn } from "@/lib/return-to";
import {
  forgetTermsAgreement,
  hasAgreedTerms,
  PRIVACY_HREF,
  rememberTermsAgreement,
  TERMS_HREF,
  TERMS_VERSION,
} from "@/lib/terms";

const noSubscribe = () => () => {};

type LoginPanelProps = {
  /** 로그인에 실패하고 돌아온 경우의 오류 (로그인 화면의 주소 쿼리) */
  initialError?: LoginError | null;
  /** 앱에서 로그인을 마쳐 화면을 옮긴 뒤 부른다. 하단 로그인 창을 닫는 데 쓴다 */
  onDone?: () => void;
};

/**
 * 로그인 본문. 약관 동의와 만 14세 이상 확인 뒤 구글·카카오 로그인을 시작한다 (스펙 R1·R4·R8).
 * 로그인 화면(S13)과 하단 로그인 창이 함께 쓴다. 돌아갈 주소는 여는 쪽이 saveLoginReturn 으로 먼저 기억한다.
 */
export function LoginPanel({ initialError = null, onDone }: LoginPanelProps) {
  const termsId = useId();
  const ageId = useId();
  const [agreed, setAgreed] = useState(false);
  const [over14, setOver14] = useState(false);
  const [pending, setPending] = useState<LoginProvider | null>(null);
  const [localError, setLocalError] = useState<LoginError | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const error = localError ?? (dismissed ? null : initialError);
  const router = useRouter();

  // 이 브라우저에서 같은 버전에 동의했으면 다시 묻지 않는다 (API 명세서 A26)
  const remembered = useSyncExternalStore(
    noSubscribe,
    () => hasAgreedTerms(),
    () => false,
  );
  const consented = remembered || (agreed && over14);
  const ready = consented && pending === null;

  async function start(provider: LoginProvider) {
    if (!consented) return;
    rememberTermsAgreement();
    setPending(provider);
    setLocalError(null);
    setDismissed(true);
    const inApp = isInApp();
    if (inApp && (getAppInfo()?.bridgeVersion ?? 0) < 2) {
      setPending(null);
      setLocalError("app_update_required");
      return;
    }
    const url = await prepareLogin(provider, inApp ? "app" : "web");
    if (!url) {
      setPending(null);
      setLocalError("invalid_request");
      return;
    }
    if (!inApp || isMockMode()) {
      window.location.assign(url);
      return;
    }

    try {
      const result = await callApp(
        "openAuthSession",
        { url, returnUrl: "axservice://auth/callback", timeoutMs: 180_000 },
        { timeoutMs: 180_000 },
      );
      if (result.type !== "success") {
        setLocalError(result.type === "timeout" ? "browser_timeout" : "cancelled");
        setPending(null);
        return;
      }

      const callback = new URL(result.url);
      if (`${callback.protocol}//${callback.host}${callback.pathname}` !== "axservice://auth/callback") {
        throw new Error("허용하지 않는 로그인 복귀 주소입니다.");
      }
      const callbackResult = parseCallbackQuery(callback.searchParams);
      if (callbackResult.kind === "error") {
        if (callbackResult.error === "terms_outdated") forgetTermsAgreement();
        setLocalError(callbackResult.error);
        setPending(null);
        return;
      }
      const outcome = await completeLogin(callbackResult.code);
      // 웹의 콜백 화면(auth-callback-view)과 같이 기억해 둔 화면으로 돌아간다
      if (outcome.ok) {
        router.replace(takeLoginReturn());
        onDone?.();
      } else {
        setLocalError(outcome.error);
        setPending(null);
      }
    } catch {
      setLocalError("exchange_failed");
      setPending(null);
    }
  }

  const copy = error ? LOGIN_ERROR_COPY[error] : null;

  return (
    <div className="flex flex-col gap-4">
      {isMockMode() && (
        <SampleDataNotice>예시 모드라 구글·카카오로 가지 않고 예시 계정으로 로그인해요.</SampleDataNotice>
      )}

      {copy && (
        <div role="alert" className="flex gap-2 rounded-xl border border-destructive/30 bg-card p-4">
          <CircleAlert className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
          <div className="flex flex-col gap-1">
            <p className="font-bold text-foreground">{copy.title}</p>
            <p className="text-sm text-muted-foreground">{copy.description}</p>
          </div>
        </div>
      )}

      {remembered ? (
        <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
          이 브라우저에서 이용약관·개인정보 처리방침(버전 {TERMS_VERSION})에 동의하고 만 14세 이상임을 확인했어요.{" "}
          <Link href={TERMS_HREF} className="text-primary underline underline-offset-2">
            이용약관 보기
          </Link>
        </p>
      ) : (
        <fieldset className="flex flex-col gap-1 rounded-xl border bg-card p-2">
          <legend className="sr-only">로그인 전 확인</legend>
          <div className="flex min-h-11 items-start gap-3 px-2 py-2">
            <Checkbox
              id={termsId}
              checked={agreed}
              onCheckedChange={(value) => setAgreed(value === true)}
              className="mt-0.5"
            />
            <div className="flex flex-col gap-1">
              <Label htmlFor={termsId} className="text-base leading-snug font-semibold">
                이용약관과 개인정보 처리방침에 동의해요 (필수)
              </Label>
              <p className="flex gap-3 text-sm">
                <Link href={TERMS_HREF} className="text-primary underline underline-offset-2">
                  이용약관 보기
                </Link>
                <Link href={PRIVACY_HREF} className="text-primary underline underline-offset-2">
                  개인정보 처리방침 보기
                </Link>
              </p>
            </div>
          </div>
          <div className="flex min-h-11 items-start gap-3 px-2 py-2">
            <Checkbox
              id={ageId}
              checked={over14}
              onCheckedChange={(value) => setOver14(value === true)}
              className="mt-0.5"
            />
            <Label htmlFor={ageId} className="text-base leading-snug font-semibold">
              만 14세 이상이에요 (필수)
            </Label>
          </div>
        </fieldset>
      )}

      <div className="flex flex-col gap-2">
        {!consented ? (
          <p className="text-center text-sm text-muted-foreground">두 항목을 모두 확인하면 로그인할 수 있어요.</p>
        ) : null}
        {(["kakao", "google"] as const).map((provider) => (
          <SocialLoginButton
            key={provider}
            provider={provider}
            pending={pending === provider}
            disabled={!ready}
            onClick={() => void start(provider)}
          />
        ))}
      </div>
    </div>
  );
}
