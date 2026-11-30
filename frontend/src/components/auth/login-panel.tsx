"use client";

import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { SocialLoginButton } from "@/components/auth/social-login-button";
import { SampleDataNotice } from "@/components/feedback/sample-data";
import { completeLogin, prepareLogin } from "@/lib/api/auth";
import { isAuthMockMode } from "@/lib/api/mock";
import { callApp, getAppInfo, isInApp } from "@/lib/bridge";
import { LOGIN_ERROR_COPY, parseCallbackQuery, type LoginError, type LoginProvider } from "@/lib/auth";
import { takeLoginReturn } from "@/lib/return-to";
import { PRIVACY_HREF, TERMS_HREF } from "@/lib/terms";

type LoginPanelProps = {
  /** 로그인에 실패하고 돌아온 경우의 오류 (로그인 화면의 주소 쿼리) */
  initialError?: LoginError | null;
  /** 앱에서 로그인을 마쳐 화면을 옮긴 뒤 부른다. 하단 로그인 창을 닫는 데 쓴다 */
  onDone?: () => void;
};

/**
 * 로그인 본문. 구글·카카오 로그인을 시작한다 (스펙 R1·R4).
 * 약관 동의는 로그인 직후 신규 가입자에게만 받는다(ConsentGate, SCRUM-211).
 * 로그인 화면(S13)과 하단 로그인 창이 함께 쓴다. 돌아갈 주소는 여는 쪽이 saveLoginReturn 으로 먼저 기억한다.
 */
export function LoginPanel({ initialError = null, onDone }: LoginPanelProps) {
  const [pending, setPending] = useState<LoginProvider | null>(null);
  const [localError, setLocalError] = useState<LoginError | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const error = localError ?? (dismissed ? null : initialError);
  const router = useRouter();

  const ready = pending === null;

  async function start(provider: LoginProvider) {
    if (!ready) return;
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
    if (!inApp || isAuthMockMode()) {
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
      {isAuthMockMode() && (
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

      <div className="flex flex-col gap-2">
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

      <p className="text-center text-sm text-muted-foreground">
        처음 로그인하면{" "}
        <Link href={TERMS_HREF} className="text-primary underline underline-offset-2">
          이용약관
        </Link>
        ·
        <Link href={PRIVACY_HREF} className="text-primary underline underline-offset-2">
          개인정보 처리방침
        </Link>{" "}
        동의를 받아요.
      </p>
    </div>
  );
}
