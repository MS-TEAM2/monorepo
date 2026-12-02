"use client";

import { useEffect, useState } from "react";

/** 첫 화면을 그린 뒤로는 true. 화면을 옮겨 새로 그려지는 틀만 나타나는 효과를 준다 */
let appMounted = false;

/**
 * 화면을 옮길 때마다 새로 그려지는 틀(template). 이전 화면은 바로 사라지고 새 화면이 반쯤 보이는 상태에서 짧게 선명해진다(globals.css `data-page-enter`).
 *
 * 브라우저 화면 전환(View Transitions)은 쓰지 않는다. iOS 웹뷰(WebKit)는 전환 중에도 새 화면을 이전 화면 스냅샷 아래에 그대로 그려
 * 이전 화면이 사라지는 동안 두 화면이 겹쳐 보였다. 이전 화면을 남기지 않으므로 어느 엔진에서도 겹치지 않는다.
 * transform 을 쓰면 안쪽 fixed 요소(지도 위 시트·하단 버튼)의 기준이 바뀌므로 투명도만 움직인다.
 * 첫 화면(정적 HTML)은 효과 없이 바로 보여 준다. 서버 HTML 과 첫 렌더가 같아야 하고, 하이드레이션 전까지 빈 화면이 되면 안 된다.
 */
export default function Template({ children }: { children: React.ReactNode }) {
  const [enter] = useState(() => appMounted);
  useEffect(() => {
    appMounted = true;
  }, []);
  return (
    <div data-page-enter={enter ? "" : undefined} className="flex flex-1 flex-col">
      {children}
    </div>
  );
}
