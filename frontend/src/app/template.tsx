"use client";

import { ViewTransition } from "react";

/**
 * 화면을 옮길 때마다 새로 그려지는 틀(template). 브라우저 View Transitions(React <ViewTransition>)로 바꾼다.
 * - 하단 탭으로 옮기면 탭 순서 방향으로 밀려난다(nav-forward·nav-back, lib/navigation tabTransitionTypes).
 * - 그 밖의 이동은 새 화면이 살짝 떠오르며 나타난다(page-in·page-out).
 * 스냅샷을 움직이므로 안쪽 fixed 요소(지도 위 시트·버튼)의 기준이 바뀌지 않는다. 지원하지 않는 웹뷰는 바로 바뀐다.
 * 애니메이션 모양은 globals.css 의 ::view-transition-* 규칙에 있다.
 */
export default function Template({ children }: { children: React.ReactNode }) {
  return (
    <ViewTransition
      enter={{ "nav-forward": "nav-forward", "nav-back": "nav-back", default: "page-in" }}
      exit={{ "nav-forward": "nav-forward", "nav-back": "nav-back", default: "page-out" }}
      default="none"
    >
      <div className="flex flex-1 flex-col">{children}</div>
    </ViewTransition>
  );
}
