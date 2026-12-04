"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";

import { COACH_DEMO_EVENT, demoEventPage } from "@/components/coach/coach-events";
import { CoachTour } from "@/components/coach/coach-tour";
import { useStartup } from "@/components/screens/startup-provider";
import { useAppMode } from "@/hooks/use-app-mode";
import {
  clearDemo,
  COACH_DEMO_KEY,
  DEMO_ATTRIBUTE,
  DEMO_EXAMPLE,
  DEMO_HOME,
  DEMO_PLACE_TOKEN,
  demoSteps,
  flowForPage,
  parseDemo,
  readDemo,
  reloadsAfter,
  resolveDemoRoute,
  usesChecklist,
  usesExampleForm,
  usesExampleSelection,
  writeDemo,
  type DemoState,
} from "@/lib/coach-demo";
import { markDemoEnded, type CoachStorage } from "@/lib/coach-marks";
import { buildDiagnosisPreview } from "@/lib/diagnosis-preview";
import { CHECKLIST_STORAGE_KEY, clearChecklistRecord } from "@/lib/checklist/progress";
import { CATEGORIES, createContractFields, INITIAL_FORM, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import type { FormState } from "@/lib/mock/startup/types";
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

/**
 * `둘러보기`(예시로 따라 해보기) 진행자. 레이아웃에 한 번 두어 화면을 넘나드는 동안에도 끊기지 않고 이어진다.
 * - 시작: 그 화면의 데모에 필요한 예시를 준비한다(예시 상권 선택·입력 칸 채우기·체크리스트 기록 치우기).
 *   준비하기 전의 값은 저장해 둔다.
 * - 진행: 단계마다 해당 화면의 요소를 짚는다. 직접 누르는 단계는 실제 버튼을 누르게 한다.
 * - 끝(마침·그만 보기·화면 이탈): 저장해 둔 값으로 되돌린다. 화면 안에만 있는 상태(동의 체크 등)가 남는 데모는 화면을 새로 불러온다.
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
  // 입력 칸을 예시로 채우기 전의 값. 화면을 새로 불러오면 입력 값도 처음으로 돌아가므로 메모리에만 둔다
  const formBackup = useRef<FormState | null>(null);

  const steps = useMemo(() => (state ? demoSteps(state.flow, variant) : []), [state, variant]);

  // 시작 이벤트
  useEffect(() => {
    const onStart = (event: Event) => {
      const page = demoEventPage(event);
      if (!page || readDemo(session())) return;
      const flow = flowForPage(page, getSessionStatus() === "logged_in");
      const next: DemoState = {
        flow,
        index: 0,
        snapshot: usesExampleSelection(flow) ? readSelectionRaw() : null,
        checklist: usesChecklist(flow) ? (local()?.getItem(CHECKLIST_STORAGE_KEY) ?? null) : null,
      };
      if (usesExampleSelection(flow)) {
        const neighborhood = NEIGHBORHOODS.find((n) => n.dongCode === DEMO_EXAMPLE.dongCode) ?? NEIGHBORHOODS[0];
        const category = CATEGORIES.find((c) => c.id === DEMO_EXAMPLE.categoryId) ?? CATEGORIES[0];
        if (!neighborhood || !category) return;
        startup.applySelection({ neighborhood, categories: [category], radiusM: DEMO_EXAMPLE.radiusM });
      }
      if (usesExampleForm(flow)) {
        formBackup.current = startup.formState;
        startup.setFormState(buildDiagnosisPreview().form);
      }
      if (flow === "contract") {
        // 올리기 단계에서 시작한다(보던 검토·결과 단계가 남아 있으면 안내할 요소가 없다)
        startup.setContractStage("upload");
        startup.setContractDraft(null);
      }
      commit(next);
      // 체크리스트는 화면이 열릴 때 기록을 읽는다. 기록이 있었다면 치우고 새로 불러와 업종 고르기부터 보여 준다
      if (flow === "guide" && next.checklist !== null) {
        clearChecklistRecord();
        window.location.reload();
      }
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

  // 단계에 들어갈 때 대신 해 주는 일. 같은 단계에서 두 번 하지 않는다
  const done = useRef<string | null>(null);
  const current = state ? steps[state.index] : undefined;
  useEffect(() => {
    if (!state || !current?.action) return;
    const key = `${state.flow}:${state.index}`;
    if (done.current === key) return;
    done.current = key;
    if (current.action === "contract-example") {
      // 올리지 않고 예시 계약서의 조건 확인 단계로 간다(예시 계약서의 값이다)
      // 반영하기를 누르면 값이 있는 칸을 모두 확인한 것으로 본다(SCRUM-312). 예시 값 그대로 바로 반영해 볼 수 있다
      startup.setContractFields(createContractFields());
      startup.setContractDraft({ files: [], diagnosisId: null, contractId: null });
      startup.setContractStage("review");
    }
  }, [state, current, startup]);

  /** 데모 전의 값으로 되돌린다 */
  function restore(from: DemoState) {
    if (usesExampleSelection(from.flow)) startup.restoreSelectionRaw(from.snapshot);
    if (usesExampleForm(from.flow)) startup.setFormState(formBackup.current ?? INITIAL_FORM);
    formBackup.current = null;
    if (usesChecklist(from.flow)) {
      try {
        if (from.checklist === null) clearChecklistRecord();
        else window.localStorage.setItem(CHECKLIST_STORAGE_KEY, from.checklist);
      } catch {
        // 저장소를 못 쓰면 되돌릴 것도 없다
      }
    }
    commit(null);
    // 곧바로 돌아간 화면에서 안내 창이 또 뜨지 않게 한다
    markDemoEnded(session());
  }

  /** 끝내고 원래 값으로 되돌린다. 마친 경우에는 데모가 시작된 화면으로 돌려보낸다 */
  function end(kind: "finish" | "skip") {
    if (!state) return;
    const { flow } = state;
    restore(state);
    // 동의 체크·고른 단계처럼 화면 안에만 있는 상태가 남으므로 화면을 새로 불러온다
    if (reloadsAfter(flow, kind)) {
      window.location.reload();
      return;
    }
    if (flow === "contract") {
      // 예시로 본 계약서를 지우고 올리기 단계로 돌아간다. 업로드 칸이 새로 그려져 동의 체크도 비어 있다
      // 길게 스크롤되는 움직임도 화면을 바쁘게 하므로 맨 위로 바로 옮긴다
      startup.startNewContract();
      window.scrollTo({ top: 0 });
    }
    const home = DEMO_HOME[flow];
    if (kind === "finish" && flow !== "explore-short") {
      if (pathname !== home) router.push(home);
    } else if (kind === "skip" && flow === "diagnose" && pathname === home) {
      // 입력하던 단계가 화면에 남으므로 새로 불러온다
      window.location.reload();
    }
  }

  // 데모가 지나지 않는 화면으로 나가면(뒤로 가기·다른 탭) 되돌리고 끝낸다
  useEffect(() => {
    if (!state) return;
    if (resolveDemoRoute(steps, state.index, pathname) === "abandon") restore(state);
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
      steps={shown}
      startIndex={state.index}
      onStepChange={(index) => commit({ ...state, index })}
      onFinish={() => end("finish")}
      onSkip={() => end("skip")}
      onEmpty={() => end("skip")}
    />
  );
}
