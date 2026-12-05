/**
 * 웹 첫 화면이 준비됐는지 앱 껍데기에 알리는 신호 (SCRUM-367).
 * 웹뷰의 onLoadEnd 는 이미지·웹폰트까지 다 받아야 와서, 화면이 이미 그려졌는데도 스플래시가 몇 초 더 남았다.
 * 그래서 DOMContentLoaded(HTML 을 다 읽고 첫 화면을 그릴 수 있는 때)에 앱으로 메시지를 보내 스플래시를 걷는다.
 * 앱 껍데기 안에서만 쓰는 신호라 packages/bridge 계약(웹 → 앱 요청)과 따로 둔다.
 * React Native 에 의존하지 않는 순수 함수만 둔다 (vitest 로 테스트).
 */

export const PAGE_READY_MESSAGE = "__ax_shell:page-ready";

/**
 * 페이지를 불러오기 전(injectedJavaScriptBeforeContentLoaded)에 넣는 스크립트.
 * 안드로이드는 이 스크립트가 늦게 돌기도 해서, 이미 DOMContentLoaded 가 지났으면 바로 보낸다.
 */
export function pageReadyScript(): string {
  const message = JSON.stringify(PAGE_READY_MESSAGE);
  return `(function(){var send=function(){var w=window.ReactNativeWebView;if(w)w.postMessage(${message});};if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",send,{once:true});else send();})();true;`;
}

/** 웹뷰에서 온 메시지가 첫 화면 준비 신호인지 */
export function isPageReadyMessage(data: string): boolean {
  return data === PAGE_READY_MESSAGE;
}

/**
 * 앱이 백그라운드에서 돌아왔을 때 웹이 살아 있는지 묻는 신호 (SCRUM-383).
 * 앱이 오래 가려져 있으면 OS 가 웹뷰 프로세스를 정리해, 돌아와도 흰 화면만 남는 일이 있다.
 * 이때는 웹뷰 이벤트가 오지 않는 기종도 있어서, 돌아올 때 웹에 확인 스크립트를 넣고 답이 없으면 다시 불러온다.
 * 앱 껍데기 안에서만 쓰는 신호이며 packages/bridge 계약과 따로 둔다.
 */
export const PAGE_ALIVE_MESSAGE = "__ax_shell:page-alive";

/** 웹이 살아 있으면 답을 보내는 스크립트. 죽은 웹뷰는 실행되지 않아 답이 없다 */
export function pageAliveScript(): string {
  const message = JSON.stringify(PAGE_ALIVE_MESSAGE);
  return `(function(){var w=window.ReactNativeWebView;if(w)w.postMessage(${message});})();true;`;
}

/** 웹뷰에서 온 메시지가 생존 확인 답인지 */
export function isPageAliveMessage(data: string): boolean {
  return data === PAGE_ALIVE_MESSAGE;
}

/** 이보다 오래 가려져 있다가 돌아오면 생존을 확인한다. 잠깐 알림 센터를 내렸다 올린 정도는 확인하지 않는다 */
export const ALIVE_CHECK_AFTER_MS = 5000;
/** 확인 스크립트를 넣고 이 시간 안에 답이 없으면 죽은 것으로 보고 다시 불러온다 */
export const ALIVE_REPLY_MS = 2000;

/** 돌아왔을 때 생존을 확인해야 하는지. hiddenAt 은 백그라운드로 간 시각(없으면 모름) */
export function shouldCheckAlive(hiddenAt: number | null, now: number): boolean {
  return hiddenAt !== null && now - hiddenAt >= ALIVE_CHECK_AFTER_MS;
}
