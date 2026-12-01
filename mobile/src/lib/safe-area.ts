/**
 * 기기 안전 영역(노치·상태 표시줄·홈 바) 높이를 웹에 알려 주는 스크립트를 만든다 (SCRUM-238).
 * 앱은 웹뷰를 화면 끝까지 그리고, 웹은 이 값(--app-safe-*)으로 위아래 버튼·탭바를 안전 영역 밖에 둔다.
 * React Native 에 의존하지 않는 순수 함수만 둔다 (vitest 로 테스트).
 */

export type SafeAreaInsets = { top: number; right: number; bottom: number; left: number };

/** 소수점 px 는 반올림하고, 음수·NaN 은 0 으로 둔다 */
function px(value: number): string {
  return `${Number.isFinite(value) && value > 0 ? Math.round(value) : 0}px`;
}

/**
 * `<html>` 에 --app-safe-top/right/bottom/left CSS 변수를 넣는 스크립트.
 * 페이지를 불러오기 전(injectedJavaScriptBeforeContentLoaded)과 화면이 돌거나 크기가 바뀔 때(injectJavaScript) 모두 쓴다.
 * 웹 페이지가 바뀌어도 `<html>` 이 새로 만들어지므로, 불러오기 전 스크립트로 매번 다시 넣는다.
 */
export function safeAreaScript(insets: SafeAreaInsets): string {
  const vars = {
    "--app-safe-top": px(insets.top),
    "--app-safe-right": px(insets.right),
    "--app-safe-bottom": px(insets.bottom),
    "--app-safe-left": px(insets.left),
  };
  return `(function(){var s=document.documentElement.style;var v=${JSON.stringify(vars)};for(var k in v)s.setProperty(k,v[k]);})();true;`;
}
