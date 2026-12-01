import { APP_INFO_GLOBAL } from "@ax/bridge";

/** 앱(웹뷰) 안이면 `<html>` 에 붙는 속성. globals.css 의 `app:` 변형이 이 속성을 본다 */
export const APP_MODE_ATTRIBUTE = "data-app";

/**
 * 앱에서 지도 위에 뜨는 창·버튼을 같은 비율로 줄이는 배율 (SCRUM-238).
 * 글자·여백·모서리가 함께 줄어 지도 앱(첨부 시안)과 비슷한 밀도가 된다. 지도 자체에는 쓰지 않는다.
 * zoom 을 준 요소는 자기 top·left 값도 같은 배율로 줄어든다.
 */
export const APP_OVERLAY_ZOOM = "app:[zoom:0.85]";

/** 개발 서버에서 브라우저로 앱 화면을 미리 볼 때 이 탭에 남기는 표시 (`?app` 으로 켜고 `?app=0` 으로 끈다) */
export const APP_PREVIEW_KEY = "ax-app-preview";

/**
 * 첫 화면을 그리기 전에 앱인지 표시하는 스크립트 (SCRUM-238).
 * 앱은 페이지가 뜨기 전에 앱 정보를 넣어 두므로(@ax/bridge), 그 값이 있으면 `<html data-app>` 을 붙인다.
 * React 가 붙기 전에 표시해야 앱에서 웹용 헤더·탭바가 잠깐 보였다 사라지지 않는다.
 *
 * `preview` 는 개발 서버에서만 켠다. 주소에 `?app` 을 붙이면 브라우저에서도 앱 모양으로 보여 주고,
 * 같은 탭에서는 새로고침·이동해도 유지한다. 배포 빌드에는 들어가지 않는다.
 */
export function appModeScript({ preview = false }: { preview?: boolean } = {}): string {
  const mark = `document.documentElement.setAttribute("${APP_MODE_ATTRIBUTE}","")`;
  if (!preview) return `if(window.${APP_INFO_GLOBAL})${mark};`;
  return (
    `try{var q=new URLSearchParams(location.search).get("app");` +
    `if(q!==null)q==="0"?sessionStorage.removeItem("${APP_PREVIEW_KEY}"):sessionStorage.setItem("${APP_PREVIEW_KEY}","1");` +
    `if(window.${APP_INFO_GLOBAL}||sessionStorage.getItem("${APP_PREVIEW_KEY}"))${mark};}catch(e){}`
  );
}

/** 앱 하단 탭 `홈`·위 왼쪽 로고를 눌렀다. 상권 지도 화면이 열린 분석창을 접어 지도만 보여 준다 (SCRUM-238) */
export const MAP_HOME_EVENT = "ax:map-home";
