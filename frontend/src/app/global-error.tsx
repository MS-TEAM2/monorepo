"use client";

import { useEffect } from "react";

import "./globals.css";

/**
 * 루트 레이아웃까지 무너질 때의 마지막 안내 (SCRUM-361). 레이아웃을 대신하므로 html·body 를 직접 그린다.
 * 레이아웃의 Provider(로그인·테마·글꼴 링크)가 없으니 이 파일은 그것들에 기대지 않는다.
 * 홈으로는 앱 라우터가 깨졌을 수 있어 router 대신 처음 주소(origin)로 페이지를 새로 불러온다.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="ko" className="h-full">
      <body className="flex min-h-full flex-col items-center justify-center gap-4 bg-background px-6 text-center text-foreground">
        <title>문제가 생겼어요 | 전지적 창업시점</title>
        <h1 role="alert" className="text-2xl font-extrabold">
          문제가 생겼어요
        </h1>
        <p className="text-ink-500">잠시 후 다시 시도해 주세요. 계속되면 홈에서 다시 시작해 주세요.</p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => retry()}
            className="min-h-11 rounded-2xl bg-primary px-5 font-extrabold text-primary-foreground"
          >
            다시 시도
          </button>
          <button
            type="button"
            onClick={() => window.location.assign(window.location.origin)}
            className="min-h-11 rounded-2xl border border-input px-5 font-bold"
          >
            홈으로
          </button>
        </div>
      </body>
    </html>
  );
}
