"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

/** 손가락이 이만큼(px) 움직여야 끌기로 본다. 덜 움직이면 탭(펼치기·접기 버튼)으로 둔다 */
const DRAG_START = 6;
/** 놓았을 때 이만큼(px) 넘게 끌었으면 펼치거나 접는다. 덜 끌었으면 원래 상태로 돌아간다 */
const SNAP = 48;
/** 놓거나 손잡이를 눌렀을 때 제자리로 붙는 시간(ms) */
const SNAP_MS = 300;
/** 붙을 때 움직임. 처음엔 빠르고 끝에서 부드럽게 멈춘다 (iOS 시트와 비슷) */
const SNAP_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";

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

/** 펼친 창에서 끌기를 시작할 수 있는 자리(손잡이·단계 탭 줄)에 붙이는 속성 */
export const SHEET_DRAG_ATTR = "data-sheet-drag";

/**
 * 이 자리에서 누른 손가락으로 끌기를 시작할지. 접힌 창은 안에 스크롤할 내용이 없어 어디서든 끌 수 있고,
 * 펼친 창은 안쪽 목록 스크롤과 겹치지 않게 SHEET_DRAG_ATTR 이 붙은 자리에서만 끈다
 */
export function canStartDrag(collapsed: boolean, inDragArea: boolean): boolean {
  return collapsed || inDragArea;
}

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** 진행 중인 settle 의 마무리 타이머. 새 움직임이 시작되면 앞의 것을 취소한다 */
const settleTimers = new WeakMap<HTMLElement, number>();

/**
 * 창을 from 높이(없으면 지금 높이)에서 to 높이로 부드럽게 옮기고, 끝나면 인라인 높이를 지워 내용에 맞게 돌려 둔다.
 * 높이를 먼저 고정하고 다음 프레임에 목표 높이를 주어 브라우저가 처음 프레임을 건너뛰지 않게 한다.
 */
function settle(el: HTMLElement, to: number, done?: () => void, from?: number) {
  const pending = settleTimers.get(el);
  if (pending !== undefined) window.clearTimeout(pending);
  const finish = () => {
    settleTimers.delete(el);
    el.style.transition = "";
    el.style.height = "";
    done?.();
  };
  const start = from ?? el.offsetHeight;
  if (reducedMotion() || Math.abs(start - to) < 2) {
    finish();
    return;
  }
  el.style.transition = "none";
  el.style.height = `${start}px`;
  void el.offsetHeight; // 시작 높이를 확정한다
  el.style.transition = `height ${SNAP_MS}ms ${SNAP_EASING}`;
  el.style.height = `${to}px`;
  settleTimers.set(el, window.setTimeout(finish, SNAP_MS + 20));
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
 * - 접힌 창은 어디서든, 펼친 창은 손잡이·단계 탭 줄(SHEET_DRAG_ATTR)에서 끌 수 있다. 손잡이 한 줄(32px)만으로는 휴대폰에서 잡기 어렵다.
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
  /** 마지막으로 그려진 창 높이. 손잡이를 눌러 펼치거나 접을 때 이 높이에서부터 움직인다 */
  const lastHeight = useRef(0);
  /** 끌기 중 높이 바꾸기를 한 프레임에 한 번만 하도록 모아 둔다 */
  const frame = useRef<number | null>(null);
  const pendingHeight = useRef<number | null>(null);
  const handlers = useRef({ onExpand, onCollapse });
  useEffect(() => {
    collapsedRef.current = collapsed;
    handlers.current = { onExpand, onCollapse };
  });

  // 창 높이를 CSS 변수로 알리고, 접힌 높이를 기억한다.
  // 변수는 문서 전체(<html>)가 아니라 창을 둔 화면 요소에만 넣는다. 끌 때마다 문서 전체 스타일을 다시 계산하면 끊긴다
  useEffect(() => {
    const el = sheetRef.current;
    const host = el?.parentElement;
    if (!enabled || !el || !host) return;
    const observer = new ResizeObserver(() => {
      const h = el.offsetHeight;
      lastHeight.current = h;
      host.style.setProperty(SHEET_HEIGHT_VAR, `${h}px`);
      if (collapsedRef.current && !drag.current) collapsedHeight.current = h;
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      host.style.removeProperty(SHEET_HEIGHT_VAR);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, [enabled]);

  // 손잡이를 눌러(끌기 없이) 펼치거나 접으면 내용이 바뀐 높이로 바로 뛰지 않고 이전 높이에서부터 움직인다
  const lastCollapsed = useRef(collapsed);
  useLayoutEffect(() => {
    const el = sheetRef.current;
    const changed = lastCollapsed.current !== collapsed;
    lastCollapsed.current = collapsed;
    if (!enabled || !el || !changed || drag.current || el.style.height !== "") return;
    const from = lastHeight.current;
    if (from <= 0) return;
    settle(el, el.offsetHeight, undefined, from);
  }, [collapsed, enabled]);

  function onPointerDown(e: ReactPointerEvent<HTMLElement>) {
    const el = sheetRef.current;
    // 앞선 끌기 뒤에 click 이 오지 않았으면 남은 표시를 지워 이번 탭을 먹지 않게 한다
    suppressClick.current = false;
    if (!enabled || !el || (e.pointerType === "mouse" && e.button !== 0)) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!canStartDrag(collapsedRef.current, Boolean(target?.closest(`[${SHEET_DRAG_ATTR}]`)))) return;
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
      // 끌기로 판단된 뒤에야 포인터를 붙잡는다. 누르자마자 붙잡으면 안쪽 칩·탭 버튼의 click 이 창으로 가 버린다
      e.currentTarget.setPointerCapture(e.pointerId);
      el.style.transition = "none";
      el.style.height = `${d.startHeight}px`;
    }
    d.dy = dy;
    // 접힌 창을 위로 끌기 시작하면 펼친 내용을 그린다. 높이는 손가락을 따라간다
    if (collapsedRef.current && dy > 0) handlers.current.onExpand();
    const max = parseFloat(getComputedStyle(el).maxHeight) || window.innerHeight;
    const min = collapsedHeight.current || d.startHeight;
    // 포인터 이벤트는 한 프레임에 여러 번 올 수 있어 마지막 값만 다음 프레임에 그린다
    pendingHeight.current = Math.min(max, Math.max(min, d.startHeight + dy));
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      if (pendingHeight.current !== null && drag.current) el.style.height = `${pendingHeight.current}px`;
    });
  }

  function onPointerEnd(e: ReactPointerEvent<HTMLElement>) {
    const d = drag.current;
    const el = sheetRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    drag.current = null;
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
    if (!d.moved || !el) return;
    suppressClick.current = true;
    if (pendingHeight.current !== null) el.style.height = `${pendingHeight.current}px`;
    pendingHeight.current = null;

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

  /** 끌기 직후 따라오는 click 은 창 안 어떤 버튼에도 닿지 않게 막는다 */
  function onClickCapture(e: ReactMouseEvent<HTMLElement>) {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    e.preventDefault();
    e.stopPropagation();
  }

  return {
    sheetRef,
    /** 창(sheetRef 를 붙인 요소)에 붙이는 포인터 처리. 앱이 아니면 아무것도 붙이지 않는다 */
    sheetDragProps: enabled
      ? { onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd, onClickCapture }
      : {},
  };
}
