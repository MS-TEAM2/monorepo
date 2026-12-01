"use client";

import { useEffect, useRef, useState } from "react";

import { CoachIntro } from "@/components/coach/coach-intro";
import { isCoachEvent, COACH_EVENT, startCoachDemo } from "@/components/coach/coach-events";
import { CoachTour } from "@/components/coach/coach-tour";
import { useAppMode } from "@/hooks/use-app-mode";
import {
  COACH_GUIDES,
  hideCoach,
  isCoachHidden,
  shouldOfferCoach,
  snoozeCoach,
  unhideCoach,
  type CoachPage,
  type CoachStorage,
} from "@/lib/coach-marks";

/** 다른 창(약정 동의·로그인 안내 등)이 떠 있거나 화면이 바뀌는 중이면 기다린다. 우리 창(data-coach)은 세지 않는다 */
function blocked(): boolean {
  if (document.visibilityState !== "visible") return true;
  if (document.documentElement.hasAttribute("data-navigating")) return true;
  // 예시로 따라 해보기가 진행 중이면 다른 화면의 첫 방문 안내가 끼어들지 않는다
  if (document.documentElement.hasAttribute("data-coach-demo")) return true;
  return document.querySelector('[role="dialog"]:not([data-coach]), [role="alertdialog"]') !== null;
}

/** 방해하는 창이 없는 상태가 이어지면(약 0.9초) 알린다. 화면이 그려지고 전환 효과가 끝난 뒤에 자연스럽게 뜨게 한다 */
function whenQuiet(callback: () => void): () => void {
  let quiet = 0;
  const timer = window.setInterval(() => {
    quiet = blocked() ? 0 : quiet + 1;
    if (quiet >= 3) {
      window.clearInterval(timer);
      callback();
    }
  }, 300);
  return () => window.clearInterval(timer);
}

function local(): CoachStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function session(): CoachStorage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

type Phase = "idle" | "intro" | "gap" | "tour";

/**
 * 화면 첫 방문 사용법 안내 (상권 지도·창업 진단·계약서 검토·체크리스트).
 * 처음 오면 안내 창을 먼저 띄우고, `둘러보기`를 누르면 화면의 주요 부분을 차례로 짚는다 (CoachTour).
 * 다시 묻는 규칙은 lib/coach-marks 를 따른다. 화면 안에 한 번만 둔다. 화면에는 아무것도 그리지 않는다(안내 중일 때만 창).
 * 웹(넓은 화면)과 앱 모양(휴대폰 폭·웹뷰)은 짚는 곳이 달라 단계를 따로 쓴다.
 */
export function CoachMarks({ page }: { page: CoachPage }) {
  const appMode = useAppMode();
  const guide = COACH_GUIDES[page];
  const [phase, setPhase] = useState<Phase>("idle");
  const [initialChecked, setInitialChecked] = useState(false);
  // 안내 창이 닫히는 동안 둘러보기를 시작할 때 쓴다
  const startTimer = useRef<number | null>(null);

  // 첫 방문: 방해하는 창이 없을 때 안내 창을 연다
  useEffect(() => {
    if (!shouldOfferCoach(page, { local: local(), session: session() })) return;
    return whenQuiet(() => {
      setInitialChecked(false);
      setPhase((current) => (current === "idle" ? "intro" : current));
    });
  }, [page]);

  // 헤더·사이드 메뉴의 `사용법` 버튼: 다시 보지 않기로 해 둔 화면도 연다. 체크 칸은 지금 설정을 보여 준다
  useEffect(() => {
    const onOpen = (event: Event) => {
      if (!isCoachEvent(event, page)) return;
      setInitialChecked(isCoachHidden(page, local()));
      setPhase((current) => (current === "idle" ? "intro" : current));
    };
    window.addEventListener(COACH_EVENT, onOpen);
    return () => window.removeEventListener(COACH_EVENT, onOpen);
  }, [page]);

  useEffect(
    () => () => {
      if (startTimer.current !== null) window.clearTimeout(startTimer.current);
    },
    [],
  );

  /** 체크했으면 더 묻지 않고, 아니면 이번 방문에서만 숨긴다. 이전에 숨겨 둔 화면을 체크 해제하고 닫으면 다시 묻게 푼다 */
  function remember(neverAgain: boolean) {
    if (neverAgain) hideCoach(page, local());
    else {
      unhideCoach(page, local());
      snoozeCoach(page, session());
    }
  }

  if (phase === "idle" || phase === "gap") return null;

  if (phase === "intro") {
    return (
      <CoachIntro
        guide={guide}
        initialChecked={initialChecked}
        onClose={(neverAgain) => {
          remember(neverAgain);
          setPhase("idle");
        }}
        onStart={(neverAgain) => {
          if (neverAgain) hideCoach(page, local());
          else unhideCoach(page, local());
          // 안내 창이 닫히는 0.2초가 지난 뒤 투어를 시작해 두 화면이 겹치지 않게 한다
          setPhase("gap");
          startTimer.current = window.setTimeout(() => setPhase("tour"), 260);
        }}
        // 예시로 따라 해보기는 지도 화면에만 있다. 시작은 레이아웃의 CoachDemo 가 맡고, 이 화면의 안내는 닫는다
        onStartDemo={
          page === "explore"
            ? (neverAgain) => {
                if (neverAgain) hideCoach(page, local());
                else unhideCoach(page, local());
                setPhase("gap");
                startTimer.current = window.setTimeout(() => {
                  startCoachDemo();
                  setPhase("idle");
                }, 260);
              }
            : undefined
        }
      />
    );
  }

  return (
    <CoachTour
      steps={guide.steps[appMode ? "app" : "web"]}
      // 끝까지 보면 더 묻지 않는다. 중간에 건너뛰면 이번 방문에서만 숨기고 다음에 또 묻는다
      onFinish={() => {
        hideCoach(page, local());
        setPhase("idle");
      }}
      onSkip={() => {
        snoozeCoach(page, session());
        setPhase("idle");
      }}
      onEmpty={() => setPhase("idle")}
    />
  );
}
