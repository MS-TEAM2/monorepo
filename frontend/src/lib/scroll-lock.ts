/**
 * 페이지 스크롤·끌기 잠금. 코치 투어처럼 화면 위에 덮는 안내가 떠 있는 동안 사용자가 끌거나 휠을 굴려도 화면이 움직이지 않게 한다.
 * - `overflow: hidden` 은 사용자 스크롤만 막고 `scrollIntoView`·`scrollTo` 같은 코드 스크롤은 그대로 둔다.
 * - iOS 웹뷰는 `overflow: hidden` 만으로 터치 스크롤이 멈추지 않아 `touchmove` 를 함께 막는다. 휠도 막는다.
 * - 스크롤이 아닌 끌기(하단 시트 끌어 올리기, 지도 옮기기)도 막는다. `pointermove`·`touchmove` 가 화면 요소에 닿지 않게
 *   문서에서 먼저 멈춘다(React 는 문서 아래 루트에서 이벤트를 받는다).
 * - 누르기(pointerdown·click)는 막지 않으므로 밝힌 버튼은 그대로 눌린다.
 * - 풀 때는 잠그기 전 인라인 값으로 돌려놓는다. 다른 창(팝업 등)의 잠금과 겹쳐도 그 값을 지우지 않는다.
 */

type LockStyle = Pick<CSSStyleDeclaration, "overflow" | "scrollbarGutter">;
type LockedEvent = "touchmove" | "wheel" | "pointermove";

export type ScrollLockDocument = {
  documentElement: { style: LockStyle };
  addEventListener: (type: LockedEvent, listener: (event: Event) => void, options: AddEventListenerOptions) => void;
  removeEventListener: (type: LockedEvent, listener: (event: Event) => void, options: EventListenerOptions) => void;
};

const LISTEN: AddEventListenerOptions = { passive: false, capture: true };

/** 스크롤을 막고 화면 요소의 끌기 처리에도 닿지 않게 한다 */
function blockScroll(event: Event) {
  if (event.cancelable) event.preventDefault();
  event.stopPropagation();
}

/** 끌기 처리에 닿지 않게만 한다. pointermove 는 막아도 스크롤과 누르기에 영향이 없다 */
function blockDrag(event: Event) {
  event.stopPropagation();
}

const HANDLERS: readonly (readonly [LockedEvent, (event: Event) => void])[] = [
  ["touchmove", blockScroll],
  ["wheel", blockScroll],
  ["pointermove", blockDrag],
];

/** 페이지 스크롤·끌기를 잠그고, 원래대로 돌려놓는 함수를 돌려준다. 돌려놓는 함수는 여러 번 불러도 한 번만 동작한다 */
export function lockPageScroll(doc: ScrollLockDocument): () => void {
  const style = doc.documentElement.style;
  const before = { overflow: style.overflow, scrollbarGutter: style.scrollbarGutter };
  style.overflow = "hidden";
  // 데스크톱에서 스크롤바가 사라지며 화면이 옆으로 밀리지 않게 자리를 남긴다
  style.scrollbarGutter = "stable";
  for (const [type, handler] of HANDLERS) doc.addEventListener(type, handler, LISTEN);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    style.overflow = before.overflow;
    style.scrollbarGutter = before.scrollbarGutter;
    for (const [type, handler] of HANDLERS) doc.removeEventListener(type, handler, { capture: true });
  };
}
