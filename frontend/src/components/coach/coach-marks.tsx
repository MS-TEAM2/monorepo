"use client";

import { CircleHelp } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CoachIntro } from "@/components/coach/coach-intro";
import { notify } from "@/components/feedback/toast";
import { isInApp } from "@/lib/bridge";
import { COACH_EVENT, isCoachEvent, startCoachDemo } from "@/components/coach/coach-events";
import {
  COACH_GUIDES,
  consumeDemoEnded,
  hideCoach,
  postponeCoach,
  shouldOfferCoach,
  type CoachPage,
  type CoachStorage,
} from "@/lib/coach-marks";

/** 다른 창(약관 동의·로그인 안내 등)이 떠 있거나 화면이 바뀌는 중이면 기다린다. 우리 창(data-coach)은 세지 않는다 */
function blocked(): boolean {
  if (document.visibilityState !== "visible") return true;
  if (document.documentElement.hasAttribute("data-navigating")) return true;
  // 둘러보기(예시로 따라 하기)가 진행 중이면 다른 화면의 안내 창이 끼어들지 않는다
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

type Phase = "idle" | "intro" | "gap";

/**
 * 화면 사용법 안내 (상권 지도·창업 진단·계약서 검토·체크리스트).
 * 화면에 들어오면 안내 창을 먼저 띄우고, `둘러보기`를 누르면 예시로 실제 화면을 오가며 따라 해 본다(CoachDemo).
 * 버튼마다 하는 일이 하나다 (SCRUM-333). `나중에`(닫기 포함)는 이번 방문 동안만 접고, `다시 보지 않기`는 이 화면 안내를 끈다.
 * 끈 화면도 헤더의 사용법 버튼·메뉴의 `이 화면 사용법`으로는 열린다. 그렇게 직접 연 창에는 둘러보기·닫기만 둔다.
 * 화면 안에 한 번만 둔다. 안내 창이 열려 있을 때만 그리고, 평소에는 아무것도 그리지 않는다.
 */
export function CoachMarks({ page }: { page: CoachPage }) {
  const guide = COACH_GUIDES[page];
  const [phase, setPhase] = useState<Phase>("idle");
  // 사용법 버튼으로 직접 열었는지
  const [manual, setManual] = useState(false);
  // 안내 창이 닫히는 동안 둘러보기를 시작할 때 쓴다
  const startTimer = useRef<number | null>(null);

  // 화면에 들어오면: 방해하는 창이 없을 때 안내 창을 연다
  useEffect(() => {
    if (!shouldOfferCoach(page, local(), session())) return;
    return whenQuiet(() => {
      // 둘러보기가 막 끝나 이 화면으로 돌아온 경우에는 한 번 건너뛴다
      if (consumeDemoEnded(session())) return;
      setManual(false);
      setPhase((current) => (current === "idle" ? "intro" : current));
    });
  }, [page]);

  // 헤더·사이드 메뉴의 `사용법` 버튼: 다시 보지 않기로 해 둔 화면도 연다
  useEffect(() => {
    const onOpen = (event: Event) => {
      if (!isCoachEvent(event, page)) return;
      setManual(true);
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

  if (phase !== "intro") return null;

  return (
    <CoachIntro
      guide={guide}
      manual={manual}
      onLater={() => {
        if (!manual) postponeCoach(page, session());
        setPhase("idle");
      }}
      onNever={() => {
        hideCoach(page, local());
        setPhase("idle");
        notify.info("이 화면 안내를 더 띄우지 않을게요", {
          description: isInApp() ? (
            "왼쪽 위 메뉴의 ‘이 화면 사용법’에서 언제든 다시 볼 수 있어요."
          ) : (
            <>
              위쪽{" "}
              <CircleHelp className="inline-block size-4 -translate-y-px align-middle" role="img" aria-label="물음표" />{" "}
              버튼에서 언제든 다시 볼 수 있어요.
            </>
          ),
        });
      }}
      onStart={() => {
        // 둘러본 화면은 이번 방문 동안 다시 묻지 않는다
        if (!manual) postponeCoach(page, session());
        // 안내 창이 닫히는 0.2초가 지난 뒤 따라 하기를 시작해 두 화면이 겹치지 않게 한다
        setPhase("gap");
        startTimer.current = window.setTimeout(() => {
          startCoachDemo(page);
          setPhase("idle");
        }, 260);
      }}
    />
  );
}
