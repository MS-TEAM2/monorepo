/**
 * 화면에 집중을 뺏는 것이 떠 있는지 본다 (SCRUM-407).
 * 하단 창 힌트처럼 사용자의 시선이 필요한 효과는 로딩 화면·약관 동의 같은 창이 모두 내려간 뒤에 시작한다.
 */

/** isScreenBusy 가 읽는 document 의 일부. 테스트에서 가짜로 바꿀 수 있게 좁혀 둔다 */
export type ScreenDocument = {
  visibilityState: string;
  documentElement: { hasAttribute(name: string): boolean };
  querySelector(selector: string): unknown;
};

/** 다른 창(dialog)이나 로딩 표시(MascotLoader)가 있거나, 화면이 가려졌거나 전환 중이면 true */
export function isScreenBusy(doc: ScreenDocument = document): boolean {
  if (doc.visibilityState !== "visible") return true;
  if (doc.documentElement.hasAttribute("data-navigating")) return true;
  return doc.querySelector('[role="dialog"], [role="alertdialog"], [data-mascot-loader]') !== null;
}

/** 확인하는 간격(ms)과, 이만큼 연속으로 조용해야 알린다 */
export const QUIET_CHECK_MS = 300;
export const QUIET_TICKS = 3;
/** 하단 창 힌트처럼 바로 보여 줘야 하는 효과가 쓰는 짧은 대기(약 0.6초) */
export const QUIET_TICKS_SHORT = 2;

/** 방해하는 것이 없는 상태가 이어지면(기본 약 0.9초) callback 을 한 번 부른다. 돌려주는 함수로 취소한다 */
export function whenScreenQuiet(
  callback: () => void,
  busy: () => boolean = isScreenBusy,
  ticks: number = QUIET_TICKS,
): () => void {
  let quiet = 0;
  const timer = setInterval(() => {
    quiet = busy() ? 0 : quiet + 1;
    if (quiet >= ticks) {
      clearInterval(timer);
      callback();
    }
  }, QUIET_CHECK_MS);
  return () => clearInterval(timer);
}
