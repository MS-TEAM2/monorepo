import { resetNavHistory } from "@/lib/nav-history";
import { getSessionVersion, subscribeSession } from "@/lib/session";
import { forgetAllTabPaths } from "@/lib/tab-memory";
import { forgetAllTabState } from "@/lib/tab-state";

/** 로그아웃과 A→B 계정 교체 때 이전 계정의 탭 경로·작업·이동 기록을 함께 비운다. */
export function subscribeTabSessionReset(): () => void {
  let sessionVersion = getSessionVersion();
  return subscribeSession(() => {
    const nextVersion = getSessionVersion();
    if (nextVersion === sessionVersion) return;
    sessionVersion = nextVersion;
    forgetAllTabPaths();
    forgetAllTabState();
    resetNavHistory();
  });
}
