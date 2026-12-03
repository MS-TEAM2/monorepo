"use client";

import { LockKeyhole } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

import { LoginPanel } from "@/components/auth/login-panel";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { loginHref } from "@/lib/auth";
import { NAV_ITEMS } from "@/lib/navigation";
import { needsLoginPrompt, saveLoginReturn } from "@/lib/return-to";
import { getSessionStatus } from "@/lib/session";

/** 안내 창에 보여 줄 화면 이름. 메뉴에 없는 화면은 따로 적는다 */
export function loginTargetLabel(href: string): string | null {
  const path = href.split(/[?#]/)[0] ?? href;
  if (path.startsWith("/report")) return "진단 결과";
  return NAV_ITEMS.find((item) => path === item.href || path.startsWith(`${item.href}/`))?.label ?? null;
}

/** 받침이 있으면 "은", 없으면 "는" */
export function withTopicParticle(word: string): string {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  const hasBatchim = code >= 0 && code <= 11171 && code % 28 !== 0;
  return `${word}${hasBatchim ? "은" : "는"}`;
}

type RequireLogin = {
  /** 로그인 상태면 바로 이동하고, 아니면 로그인 창을 띄운다. 이동했으면 true */
  navigate: (href: string) => boolean;
  /** 링크 클릭에 쓴다. 로그인 창을 띄웠으면 true 를 돌려주고 호출한 쪽이 기본 이동을 막는다 */
  prompt: (href: string) => boolean;
  /**
   * 하단 로그인 창을 연다. 로그인하면 returnPath(없으면 지금 화면)로 돌아온다.
   * feature 를 주면 "로그인 필요" 안내로 띄운다. 예시 화면 안의 실제 기능(계약서 올리기 등)에 쓴다 (SCRUM-325)
   */
  openLogin: (returnPath?: string, feature?: string) => void;
};

const LoginRequiredContext = createContext<RequireLogin | null>(null);

function currentPath(): string {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

/** 열린 로그인 창. locked 면 로그인이 필요한 기능을 눌러서 연 것이고, label 은 그 기능 이름이다 */
type SheetState = { locked: boolean; label: string | null };

/**
 * 로그인 창: 휴대폰 폭은 하단에서 올라오고, 넓은 화면은 가운데 모달로 뜬다 (Notion 기획서 2장: 로그인이 필요한 기능을 누르면 이유를 알리고 로그인을 받는다).
 * 로그아웃 상태로 보호 화면을 누르거나 로그인 버튼을 누르면 화면 아래에서 창이 올라온다.
 * 열 때 돌아갈 주소를 기억해 두므로 로그인하면 그 화면으로 돌아온다(specs/social-login R4).
 * 주소를 직접 열거나 401 이 나면 AuthGuard 가 로그인 화면(/login)으로 보낸다.
 */
export function LoginRequiredProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [sheet, setSheet] = useState<SheetState | null>(null);

  const openLogin = useCallback((returnPath?: string, feature?: string) => {
    saveLoginReturn(returnPath ?? currentPath());
    setSheet({ locked: feature !== undefined, label: feature ?? null });
  }, []);

  // 정적 HTML 은 로그아웃 상태로 그려지므로 누른 순간의 저장소를 읽는다
  const prompt = useCallback((href: string) => {
    if (!needsLoginPrompt(href, getSessionStatus())) return false;
    saveLoginReturn(href);
    setSheet({ locked: true, label: loginTargetLabel(href) });
    return true;
  }, []);

  const navigate = useCallback(
    (href: string) => {
      if (prompt(href)) return false;
      router.push(href);
      return true;
    },
    [prompt, router],
  );

  const value = useMemo(() => ({ navigate, prompt, openLogin }), [navigate, prompt, openLogin]);

  return (
    <LoginRequiredContext.Provider value={value}>
      {children}
      <Sheet open={sheet !== null} onOpenChange={(open) => !open && setSheet(null)}>
        <SheetContent side="adaptive" className="gap-0 overflow-y-auto">
          <SheetHeader>
            {sheet?.locked ? (
              <span className="inline-flex w-fit items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5 text-[12px] font-extrabold text-primary">
                <LockKeyhole className="size-3" aria-hidden="true" />
                로그인 필요
              </span>
            ) : null}
            <SheetTitle className="text-lg font-extrabold text-foreground">
              {sheet?.locked
                ? sheet.label
                  ? `${withTopicParticle(sheet.label)} 로그인 후 쓸 수 있어요`
                  : "로그인이 필요한 기능이에요"
                : "로그인"}
            </SheetTitle>
            <SheetDescription className="text-sm text-ink-500">
              진단·계약서 검토 결과는 내 계정에만 저장돼요. 로그인하면 보던 화면으로 돌아와요.
            </SheetDescription>
          </SheetHeader>
          {/* safe-bottom 은 데스크톱에서 0 이라 아래 여백을 지운다. 기본 여백과 안전 영역 중 큰 값을 쓴다 */}
          <div className="px-5 pb-[max(1.5rem,var(--safe-bottom))]">
            <LoginPanel onDone={() => setSheet(null)} />
          </div>
        </SheetContent>
      </Sheet>
    </LoginRequiredContext.Provider>
  );
}

/** 프로바이더 밖(단위 테스트 등)에서는 안내 없이 그대로 이동한다 */
const PASS_THROUGH: RequireLogin = {
  prompt: () => false,
  openLogin: (returnPath) => {
    saveLoginReturn(returnPath ?? currentPath());
    // 프로바이더 밖에서는 router 를 쓸 수 없어 로그인 화면으로 바로 간다
    window.location.assign(loginHref());
  },
  navigate: (href) => {
    window.location.assign(href);
    return true;
  },
};

export function useRequireLogin(): RequireLogin {
  return useContext(LoginRequiredContext) ?? PASS_THROUGH;
}
