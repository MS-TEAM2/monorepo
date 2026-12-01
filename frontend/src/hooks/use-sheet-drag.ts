"use client";

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";

/** 손가락이 이만큼(px) 움직여야 끌기로 본다. 덜 움직이면 탭(펼치기·접기 버튼)으로 둔다 */
const DRAG_START = 6;
/** 놓았을 때 이만큼(px) 넘게 끌었으면 펼치거나 접는다. 덜 끌었으면 원래 상태로 돌아간다 */
const SNAP = 48;
/** 놓은 뒤 제자리로 붙는 시간(ms) */
const SNAP_MS = 220;

/** 앱 하단 분석창 높이를 담는 CSS 변수. 현위치 버튼이 이 값을 보고 창 오른쪽 위에 붙는다 */
export const SHEET_HEIGHT_VAR = "--entry-sheet-h";

type DragState = {
  pointerId: number;
  startY: number;
  startHeight: number;
  startCollapsed: boolean;
  moved: boolean;
  dy: number;
};

/**
 * 끌기를 놓았을 때 창을 펼친 채로 둘지. dy 는 위로 끈 거리(px, 아래로 끌면 음수).
 * 접힌 창은 SNAP 넘게 올려야 펼치고, 펼친 창은 SNAP 넘게 내려야 접는다. 덜 끌면 원래 상태로 돌아간다
 */
export function shouldStayOpen(startCollapsed: boolean, dy: number): boolean {
  return startCollapsed ? dy > SNAP : dy >= -SNAP;
}

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** 창을 지금 높이에서 to 높이로 부드럽게 옮기고, 끝나면 인라인 높이를 지워 내용에 맞게 돌려 둔다 */
function settle(el: HTMLElement, to: number, done?: () => void) {
  const finish = () => {
    el.style.transition = "";
    el.style.height = "";
    done?.();
  };
  if (reducedMotion() || Math.abs(el.offsetHeight - to) < 2) {
    finish();
    return;
  }
  el.style.transition = `height ${SNAP_MS}ms cubic-bezier(0.2, 0, 0, 1)`;
  el.style.height = `${to}px`;
  window.setTimeout(finish, SNAP_MS);
}

/** 인라인 높이를 잠깐 지우고 내용에 맞는 높이(최대 높이 안)를 잰다 */
function naturalHeight(el: HTMLElement): number {
  const current = el.style.height;
  el.style.height = "";
  const h = el.offsetHeight;
  el.style.height = current;
  return h;
}

/**
 * 앱 하단 분석창을 손잡이로 끌어 올리고 내리게 한다 (SCRUM-238 비교안, 네이버 지도처럼).
 * - 접힌 창을 위로 끌면 바로 펼친 내용을 그리고, 손가락을 따라 높이가 늘어난다. SNAP 이상 끌고 놓으면 펼친 채로 붙는다.
 * - 펼친 창을 아래로 SNAP 이상 끌고 놓으면 접힌 높이까지 내려가며 접힌다.
 * - 끌지 않고 누르기만 하면 손잡이 버튼의 탭(펼치기·접기)이 그대로 동작한다. 끌기만으로 조작하지 않도록 남겨 둔다 (WCAG 2.5.7)
 * 창 높이는 SHEET_HEIGHT_VAR 로 알려 현위치 버튼이 창 위에 따라붙게 한다.
 */
export function useSheetDrag({
  enabled,
  collapsed,
  onExpand,
  onCollapse,
}: {
  enabled: boolean;
  collapsed: boolean;
  onExpand: () => void;
  onCollapse: () => void;
}) {
  const sheetRef = useRef<HTMLElement | null>(null);
  const drag = useRef<DragState | null>(null);
  /** 끌기가 끝난 직후 따라오는 click 을 무시한다 */
  const suppressClick = useRef(false);
  /** 마지막으로 잰 접힌 창 높이. 펼친 창을 접을 때 이 높이까지 내린다 */
  const collapsedHeight = useRef(0);
  const collapsedRef = useRef(collapsed);
  const handlers = useRef({ onExpand, onCollapse });
  useEffect(() => {
    collapsedRef.current = collapsed;
    handlers.current = { onExpand, onCollapse };
  });

  // 창 높이를 CSS 변수로 알리고, 접힌 높이를 기억한다
  useEffect(() => {
    const el = sheetRef.current;
    if (!enabled || !el) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      const h = el.offsetHeight;
      root.style.setProperty(SHEET_HEIGHT_VAR, `${h}px`);
      if (collapsedRef.current && !drag.current) collapsedHeight.current = h;
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty(SHEET_HEIGHT_VAR);
    };
  }, [enabled]);

  function onPointerDown(e: ReactPointerEvent<HTMLElement>) {
    const el = sheetRef.current;
    if (!enabled || !el || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startHeight: el.offsetHeight,
      startCollapsed: collapsedRef.current,
      moved: false,
      dy: 0,
    };
  }

  function onPointerMove(e: ReactPointerEvent<HTMLElement>) {
    const d = drag.current;
    const el = sheetRef.current;
    if (!d || !el || e.pointerId !== d.pointerId) return;
    const dy = d.startY - e.clientY; // 위로 끌면 +
    if (!d.moved && Math.abs(dy) < DRAG_START) return;
    if (!d.moved) {
      d.moved = true;
      el.style.transition = "none";
      el.style.height = `${d.startHeight}px`;
    }
    d.dy = dy;
    // 접힌 창을 위로 끌기 시작하면 펼친 내용을 그린다. 높이는 손가락을 따라간다
    if (collapsedRef.current && dy > 0) handlers.current.onExpand();
    const max = parseFloat(getComputedStyle(el).maxHeight) || window.innerHeight;
    const min = collapsedHeight.current || d.startHeight;
    el.style.height = `${Math.min(max, Math.max(min, d.startHeight + dy))}px`;
  }

  function onPointerEnd(e: ReactPointerEvent<HTMLElement>) {
    const d = drag.current;
    const el = sheetRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    drag.current = null;
    if (!d.moved || !el) return;
    suppressClick.current = true;

    if (shouldStayOpen(d.startCollapsed, d.dy)) {
      if (collapsedRef.current) handlers.current.onExpand();
      settle(el, naturalHeight(el));
      return;
    }
    // 접는다: 접힌 높이까지 내린 뒤 접힌 내용으로 바꾼다
    settle(el, collapsedHeight.current || d.startHeight, () => {
      if (!collapsedRef.current) handlers.current.onCollapse();
    });
  }

  /** 손잡이 버튼의 click. 끌기 직후의 click 이면 false 를 돌려 탭 동작을 건너뛰게 한다 */
  function takeClick(): boolean {
    if (suppressClick.current) {
      suppressClick.current = false;
      return false;
    }
    return true;
  }

  return {
    sheetRef,
    takeSheetClick: takeClick,
    /** 손잡이에 붙이는 포인터 처리. 앱이 아니면 아무것도 붙이지 않는다 */
    sheetHandleProps: enabled
      ? { onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd }
      : {},
  };
}
