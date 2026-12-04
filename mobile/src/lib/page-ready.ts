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
