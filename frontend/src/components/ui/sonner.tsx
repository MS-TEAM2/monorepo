"use client";

import { Toaster as Sonner, type ToasterProps } from "sonner";

/**
 * 공통 토스트 자리. 웹·앱 모두 화면 아래 가운데, 하단 탭바와 아래에 붙은 확인 버튼 위(--toast-bottom)에 뜬다.
 * 띄우기와 모양은 components/feedback/toast 의 notify·alertAt 이 맡는다.
 */
const BOTTOM = "var(--toast-bottom)";

function Toaster(props: ToasterProps) {
  return (
    <Sonner
      position="bottom-center"
      offset={{ bottom: BOTTOM }}
      mobileOffset={{ bottom: BOTTOM, left: "16px", right: "16px" }}
      visibleToasts={2}
      gap={8}
      {...props}
    />
  );
}

export { Toaster };
