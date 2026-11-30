import Image from "next/image";
import { LoaderCircle } from "lucide-react";

import type { LoginProvider } from "@/lib/auth";
import { cn } from "@/lib/utils";

/**
 * 카카오·구글 공식 디자인 가이드를 따른 로그인 버튼.
 * - 카카오: 컨테이너 #FEE500, 심볼 #000, 레이블 #000 85%, 모서리 12px
 *   (developers.kakao.com/docs/latest/ko/kakaologin/design-guide)
 * - 구글: Light 테마(흰 배경, 1px #747775 테두리, #1F1F1F 글자), 직사각형, 공식 "G" 로고
 *   (developers.google.com/identity/branding-guidelines)
 * 두 버튼은 같은 크기로 두어 구글 가이드의 동등 노출 조건을 지킨다. 나란히 놓였을 때 모양이 어긋나지 않게
 * 구글은 알약형 대신 가이드가 허용하는 직사각형을 쓰고, 모서리는 가이드에 값이 없어 카카오의 12px 에 맞췄다.
 * 레이블은 팀 결정으로 "OO 계정으로 로그인" 형태로 맞췄다. 카카오 가이드의 표준 레이블("카카오 로그인")과 다르다.
 * 글꼴은 팀 결정으로 두 버튼 모두 서비스 기본 글꼴(Pretendard)을 쓴다. 카카오 가이드의 "OS 기본 서체"와 다르다.
 * 이동 중에도 레이블은 그대로 두고 오른쪽에 진행 표시만 더한다.
 */
const PROVIDER: Record<LoginProvider, { label: string; className: string }> = {
  kakao: {
    label: "카카오 계정으로 로그인",
    className: "bg-kakao-container text-kakao-label",
  },
  google: {
    label: "Google 계정으로 로그인",
    className: "border border-google-stroke bg-google-fill text-google-label",
  },
};

type SocialLoginButtonProps = {
  provider: LoginProvider;
  pending?: boolean;
  disabled?: boolean;
  onClick: () => void;
};

export function SocialLoginButton({ provider, pending = false, disabled, onClick }: SocialLoginButtonProps) {
  const { label, className } = PROVIDER[provider];
  return (
    <button
      type="button"
      disabled={disabled}
      aria-busy={pending}
      onClick={onClick}
      className={cn(
        "relative flex h-12 w-full cursor-pointer items-center justify-center rounded-[12px] px-12 text-base font-medium outline-none",
        "focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
    >
      <span className="absolute top-1/2 left-3.5 flex -translate-y-1/2 items-center" aria-hidden="true">
        {provider === "kakao" ? <KakaoSymbol /> : <Image src="/brand/google-g.png" alt="" width={24} height={24} />}
      </span>
      <span>{label}</span>
      {pending ? (
        <LoaderCircle className="absolute top-1/2 right-3.5 size-5 -translate-y-1/2 animate-spin" aria-hidden="true" />
      ) : null}
    </button>
  );
}

/** 카카오 리소스(developers.kakao.com/tool/resource/login) 표준 버튼의 말풍선 심볼 경로. 모양·비율·색을 바꾸지 않는다 */
function KakaoSymbol() {
  return (
    <svg viewBox="61.5225 16.5225 12.9555 12.9555" className="size-4.5 fill-kakao-symbol">
      <path d="M68.001 16.5225C64.4222 16.5225 61.5225 19.0037 61.5225 22.0641C61.5225 24.0312 62.7219 25.7596 64.5292 26.7423L63.9181 29.2113C63.8954 29.285 63.9132 29.364 63.9619 29.4184C63.9975 29.457 64.0461 29.478 64.0931 29.478C64.1337 29.478 64.1742 29.464 64.2082 29.4341L66.834 27.5144C67.2117 27.5723 67.6007 27.6039 67.9994 27.6039C71.5767 27.6039 74.478 25.1226 74.478 22.0623C74.478 19.002 71.5783 16.5225 68.001 16.5225Z" />
    </svg>
  );
}
