"use client";

import { ArrowLeft, LockKeyhole } from "lucide-react";
import { useRouter } from "next/navigation";
import { useSyncExternalStore } from "react";

import { LoginPanel } from "@/components/auth/login-panel";
import { StreetScene } from "@/components/illustrations";
import { Button } from "@/components/ui/button";
import { parseLoginError } from "@/lib/auth";
import { isLoginRequired, lastPublicPath } from "@/lib/return-to";

const noSubscribe = () => () => {};

/**
 * S13 로그인 화면. 주소를 직접 열었거나, 로그인 실패로 돌아왔거나, 세션이 만료돼 AuthGuard 가 보낸 경우에 쓴다.
 * 화면 안에서 로그인을 누르면 하단 로그인 창(LoginRequiredProvider)이 같은 LoginPanel 을 띄운다.
 */
export function LoginView() {
  // 정적 내보내기라 쿼리는 브라우저에서 읽는다. 실패하고 돌아온 경우 error 가 붙어 있다
  const search = useSyncExternalStore(
    noSubscribe,
    () => window.location.search,
    () => "",
  );
  const query = new URLSearchParams(search);
  const error = parseLoginError(query);
  const required = isLoginRequired(query);
  const router = useRouter();

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-4 py-10">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl leading-snug font-extrabold">로그인</h1>
        <p className="text-muted-foreground">
          진단·계약서 확인 결과를 내 계정에 저장하고 다른 기기에서도 이어서 볼 수 있어요.
        </p>
      </header>

      {/* 빈 가운데를 서비스 소개 그림으로 채운다. 로그인이 필요하다는 안내가 있으면 그것이 먼저다 */}
      {!required && (
        <figure className="space-y-3">
          <StreetScene className="mx-auto max-w-sm" />
          <figcaption className="text-center text-[15px] leading-relaxed text-ink-500">
            고른 자리의 상권과 생존 가능성, 손익,
            <br />
            계약서 특약까지 한 번에 확인해요.
          </figcaption>
        </figure>
      )}

      {required && !error && (
        <div role="note" className="flex gap-2 rounded-xl border bg-card p-4">
          <LockKeyhole className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
          <div className="flex flex-col gap-1">
            <p className="font-bold text-foreground">로그인이 필요한 기능이에요</p>
            <p className="text-sm text-muted-foreground">
              진단·계약서 확인 결과는 내 계정에만 저장돼요. 로그인하면 보던 화면으로 돌아와요.
            </p>
          </div>
        </div>
      )}

      <div className="safe-bottom mt-auto flex flex-col gap-2">
        {/* 쿼리를 읽은 뒤 다시 그려 오류를 반영한다 */}
        <LoginPanel key={search} initialError={error} />
        <Button type="button" variant="ghost" className="min-h-11 w-full" onClick={() => router.push(lastPublicPath())}>
          <ArrowLeft aria-hidden="true" />
          이전 화면으로
        </Button>
      </div>
    </main>
  );
}
