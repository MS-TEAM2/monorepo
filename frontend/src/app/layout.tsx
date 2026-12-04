import type { Metadata, Viewport } from "next";

import { AppModeSync } from "@/components/layout/app-mode-sync";
import { TabMemory } from "@/components/layout/tab-memory";
import { PushOptIn } from "@/components/layout/push-opt-in";
import { PushSync } from "@/components/layout/push-sync";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { AuthGuard } from "@/components/auth/auth-guard";
import { ConsentGate } from "@/components/auth/consent-gate";
import { LoginRequiredProvider } from "@/components/auth/login-required";
import { CoachDemo } from "@/components/coach/coach-demo";
import { BottomTabBar } from "@/components/layout/bottom-tab-bar";
import { StartupProvider } from "@/components/screens/startup-provider";
import { Toaster } from "@/components/ui/sonner";
import { InteractionWarmup } from "@/components/layout/interaction-warmup";
import { SiteHeader } from "@/components/ui/site-header";
import { TooltipProvider } from "@/components/ui/tooltip";
import { appModeScript } from "@/lib/app-mode";
import { cn } from "@/lib/utils";
import { HEADER_NAV_ITEMS } from "@/lib/navigation";
import "./globals.css";

/**
 * Pretendard 가변 글꼴은 jsDelivr CDN 에서 받는다 (SCRUM-332). 버전을 고정하고, 화면에 쓰인 글자 조각만 받는 dynamic subset 을 쓴다.
 * CDN 에 닿지 않으면 globals.css `--font-sans` 의 시스템 글꼴로 보인다
 */
const PRETENDARD_CSS =
  "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css";

export const metadata: Metadata = {
  title: {
    default: "전지적 창업시점",
    template: "%s | 전지적 창업시점",
  },
  description: "외식업 창업을 위한 상권 분석과 계약 검토 도구",
  applicationName: "전지적 창업시점",
};

export const viewport: Viewport = {
  themeColor: "#C2410C",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // 앱이면 첫 화면 전에 data-app 을 붙이므로 서버 HTML 과 속성이 달라도 경고하지 않는다
    <html lang="ko" className="h-full" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://cdn.jsdelivr.net" crossOrigin="anonymous" />
        <link rel="stylesheet" href={PRETENDARD_CSS} crossOrigin="anonymous" />
        {/* 개발 서버에서는 `?app` 으로 브라우저에서도 앱 화면을 볼 수 있다 */}
        <script
          dangerouslySetInnerHTML={{
            __html: appModeScript({ preview: process.env.NODE_ENV === "development" }),
          }}
        />
      </head>
      <body className="flex min-h-full flex-col">
        <AppModeSync />
        <TabMemory />
        <PushSync />
        <PushOptIn />
        <TooltipProvider delayDuration={200}>
          <StartupProvider>
            <LoginRequiredProvider>
              <SiteHeader navigation={HEADER_NAV_ITEMS} />
              <AppSidebar />
              {/* 앱에서는 헤더 대신 위 왼쪽 메뉴 버튼 자리(가장자리 + 버튼 높이 + 여유)만큼 비운다 */}
              <div
                className={cn(
                  "flex flex-1 flex-col app:pt-[calc(var(--edge)*2+var(--ctrl-h)+var(--safe-top))]",
                  // 하단 탭바 여백은 여기서 주지 않는다. 앱 지도 화면은 화면에 고정돼 있어 여백을 주면 문서가 스크롤되고,
                  // 지도를 끌 때 문서가 함께 움직여 분석창이 흔들린다. 일반 화면은 PageShell 이 앱 탭바만큼 비운다.
                )}
              >
                <AuthGuard>
                  <ConsentGate>{children}</ConsentGate>
                </AuthGuard>
              </div>
              <BottomTabBar />
              <CoachDemo />
            </LoginRequiredProvider>
          </StartupProvider>
        </TooltipProvider>
        <Toaster />
        <InteractionWarmup />
      </body>
    </html>
  );
}
