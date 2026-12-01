"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";

import { COACH_DEMO_EVENT } from "@/components/coach/coach-events";
import { CoachTour } from "@/components/coach/coach-tour";
import { useStartup } from "@/components/screens/startup-provider";
import { useAppMode } from "@/hooks/use-app-mode";
import {
  clearDemo,
  COACH_DEMO_KEY,
  DEMO_EXAMPLE,
  DEMO_HOME_PATH,
  DEMO_PLACE_TOKEN,
  demoSteps,
  parseDemo,
  readDemo,
  resolveDemoRoute,
  writeDemo,
  type DemoState,
} from "@/lib/coach-demo";
import { hideCoach, snoozeCoach, type CoachStorage } from "@/lib/coach-marks";
import { CATEGORIES, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import { getSessionStatus } from "@/lib/session";
import { readSelectionRaw } from "@/lib/startup-selection";

function session(): CoachStorage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function local(): CoachStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 진행 상태가 바뀌었다고 알리는 이벤트(같은 탭의 sessionStorage 는 storage 이벤트가 오지 않는다) */
const STATE_EVENT = "ax:coach-demo-state";

function subscribe(onChange: () => void): () => void {
  window.addEventListener(STATE_EVENT, onChange);
  return () => window.removeEventListener(STATE_EVENT, onChange);
}

function snapshotRaw(): string | null {
  return session()?.getItem(COACH_DEMO_KEY) ?? null;
}

/** 데모가 진행 중인 동안 `<html data-coach-demo>` 를 붙인다. 다른 화면의 첫 방문 안내가 끼어들지 않게 한다 */
const DEMO_ATTRIBUTE = "data-coach-demo";

/**
 * `예시로 따라 해보기` 진행자. 레이아웃에 한 번 두어 화면을 넘나드는 동안에도 끊기지 않고 이어진다.
 * - 시작: 지금 지도 선택값을 저장해 두고 예시 상권을 미리 고른다.
 * - 진행: 단계마다 해당 화면의 요소를 짚는다. 직접 누르는 단계는 실제 버튼을 누르게 한다.
 * - 끝(마침·그만 보기·화면 이탈·새로고침 뒤 이어가지 못함): 저장해 둔 선택값으로 되돌린다.
 * 새로고침하면 sessionStorage 의 단계부터 이어가고, 데모가 지나지 않는 화면으로 가면 끝낸다.
 */
export function CoachDemo() {
  const startup = useStartup();
  const router = useRouter();
  const pathname = usePathname() ?? "/";
  const appMode = useAppMode();
  const variant = appMode ? "app" : "web";
  // 진행 상태는 sessionStorage 가 원본이다. 새로고침해도 이어가고, 정적 HTML 에서는 없는 것으로 그린다
  const raw = useSyncExternalStore(subscribe, snapshotRaw, () => null);
  const state = useMemo(() => parseDemo(raw), [raw]);
  /** 진행 상태를 바꾸고 알린다. null 이면 끝낸다 */
  const commit = useCallback((next: DemoState | null) => {
    if (next) writeDemo(session(), next);
    else clearDemo(session());
    window.dispatchEvent(new Event(STATE_EVENT));
  }, []);

  const steps = useMemo(() => (state ? demoSteps(state.flow, variant) : []), [state, variant]);

  // 시작 이벤트
  useEffect(() => {
    const onStart = () => {
      if (readDemo(session())) return;
      const neighborhood = NEIGHBORHOODS.find((n) => n.dongCode === DEMO_EXAMPLE.dongCode) ?? NEIGHBORHOODS[0];
      const category = CATEGORIES.find((c) => c.id === DEMO_EXAMPLE.categoryId) ?? CATEGORIES[0];
      if (!neighborhood || !category) return;
      const next: DemoState = {
        // 로그인하지 않았으면 진단 화면을 쓸 수 없어 상권 요약까지만 보여 준다
        flow: getSessionStatus() === "logged_in" ? "full" : "short",
        index: 0,
        snapshot: readSelectionRaw(),
      };
      startup.applySelection({ neighborhood, categories: [category], radiusM: DEMO_EXAMPLE.radiusM });
      commit(next);
    };
    window.addEventListener(COACH_DEMO_EVENT, onStart);
    return () => window.removeEventListener(COACH_DEMO_EVENT, onStart);
  }, [startup, commit]);

  // 진행 중 표시
  useEffect(() => {
    const root = document.documentElement;
    if (state) root.setAttribute(DEMO_ATTRIBUTE, "");
    else root.removeAttribute(DEMO_ATTRIBUTE);
    return () => root.removeAttribute(DEMO_ATTRIBUTE);
  }, [state]);

  /** 끝내고 시작 전 지도 선택값으로 되돌린다 */
  function end(kind: "finish" | "skip", goHome: boolean) {
    if (!state) return;
    startup.restoreSelectionRaw(state.snapshot);
    commit(null);
    if (kind === "finish") hideCoach("explore", local());
    else snoozeCoach("explore", session());
    if (goHome && pathname !== DEMO_HOME_PATH) router.push(DEMO_HOME_PATH);
  }

  // 데모가 지나지 않는 화면으로 나가면(뒤로 가기·다른 탭) 되돌리고 끝낸다
  useEffect(() => {
    if (!state) return;
    if (resolveDemoRoute(steps, state.index, pathname) === "abandon") {
      startup.restoreSelectionRaw(state.snapshot);
      commit(null);
      snoozeCoach("explore", session());
    }
    // 화면이 바뀔 때만 본다(단계 번호가 바뀌는 중에는 화면이 먼저 바뀐 뒤 단계가 따라온다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const place = useMemo(() => {
    const neighborhood =
      NEIGHBORHOODS.find((n) => n.dongCode === startup.neighborhood.dongCode) ?? startup.neighborhood;
    const category = startup.categories[0] ?? startup.category;
    const radius = startup.radiusM >= 1000 ? "1km" : `${startup.radiusM}m`;
    return `${neighborhood.name} · ${category.label} · 반경 ${radius}`;
  }, [startup.neighborhood, startup.categories, startup.category, startup.radiusM]);

  const shown = useMemo(
    () => steps.map((step) => ({ ...step, body: step.body.replace(DEMO_PLACE_TOKEN, place) })),
    [steps, place],
  );

  if (!state || shown.length === 0) return null;

  return (
    <CoachTour
      dynamic
      steps={shown}
      startIndex={state.index}
      onStepChange={(index) => {
        commit({ ...state, index });
      }}
      // 마지막 카드의 버튼: 진단까지 본 사람은 지도로 돌려보내고, 지도에서 마친 사람은 그대로 둔다
      onFinish={() => end("finish", state.flow === "full")}
      onSkip={() => end("skip", false)}
      onEmpty={() => end("skip", false)}
    />
  );
}
