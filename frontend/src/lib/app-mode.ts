import { APP_INFO_GLOBAL } from "@ax/bridge";

/** 앱(웹뷰) 안이면 `<html>` 에 붙는 속성. globals.css 의 `app:` 변형이 이 속성을 본다 */
export const APP_MODE_ATTRIBUTE = "data-app";

/**
 * 앱이면 `<html>` 에 함께 붙는 기기 종류(ios·android). 운영체제마다 다른 화면 아래 시스템 영역에 맞춰
 * 하단 탭바 높이를 다르게 둔다 (globals.css `--tabbar-bottom`).
 */
export const APP_PLATFORM_ATTRIBUTE = "data-app-platform";

/** 앱 정보의 platform 을 속성 값으로. 모르는 값이면 빈 문자열 */
export function appPlatformValue(info: unknown): string {
  const platform = typeof info === "object" && info !== null && "platform" in info ? info.platform : null;
  return platform === "ios" || platform === "android" ? platform : "";
}

/**
 * 앱에서 지도 위에 뜨는 창·버튼을 같은 비율로 줄이는 배율 (SCRUM-238).
 * 글자·여백·모서리가 함께 줄어 지도 앱(첨부 시안)과 비슷한 밀도가 된다. 지도 자체에는 쓰지 않는다.
 * zoom 을 준 요소는 자기 top·left 값도 같은 배율로 줄어든다.
 */
export const APP_OVERLAY_ZOOM = "app:[zoom:0.85]";

/** 개발 서버에서 브라우저로 앱 화면을 미리 볼 때 이 탭에 남기는 표시 (`?app` 으로 켜고 `?app=0` 으로 끈다) */
export const APP_PREVIEW_KEY = "ax-app-preview";

/**
 * 휴대폰 폭의 웹 브라우저도 앱과 같은 화면으로 그린다(떠 있는 로고·≡ 메뉴·하단 탭·지도 위 분석창).
 * 넓은 화면(768px 이상)은 웹 헤더·메뉴를 쓴다. 기준은 Tailwind `md` 와 같다.
 * `data-app` 은 "앱 모양으로 그린다"는 뜻이고, 카메라·스캔처럼 앱에서만 되는 기능은 앱 정보(useAppInfo·isInApp)로 따로 가린다.
 */
export const MOBILE_APP_UI_QUERY = "(max-width: 767px)";

/**
 * 첫 화면을 그리기 전에 앱 모양으로 그릴지 표시하는 스크립트 (SCRUM-238).
 * 앱은 페이지가 뜨기 전에 앱 정보를 넣어 두므로(@ax/bridge), 그 값이 있거나 휴대폰 폭이면 `<html data-app>` 을 붙인다.
 * 기기 종류(data-app-platform)는 앱 정보가 있을 때만 붙인다.
 * React 가 붙기 전에 표시해야 웹용 헤더·탭바가 잠깐 보였다 사라지지 않는다. 화면 폭이 바뀌면 AppModeSync 가 맞춘다.
 *
 * `preview` 는 개발 서버에서만 켠다. 주소에 `?app` 을 붙이면 넓은 브라우저에서도 앱 모양으로 보여 주고,
 * 같은 탭에서는 새로고침·이동해도 유지한다. 배포 빌드에는 들어가지 않는다.
 */
export function appModeScript({ preview = false }: { preview?: boolean } = {}): string {
  const info = `window.${APP_INFO_GLOBAL}`;
  const platform =
    `var p=${info}&&${info}.platform;` +
    `if(p==="ios"||p==="android")document.documentElement.setAttribute("${APP_PLATFORM_ATTRIBUTE}",p);`;
  const narrow = `(window.matchMedia&&window.matchMedia("${MOBILE_APP_UI_QUERY}").matches)`;
  const mark = `document.documentElement.setAttribute("${APP_MODE_ATTRIBUTE}","")`;
  if (!preview) return `try{${platform}if(${info}||${narrow})${mark}}catch(e){}`;
  return (
    `try{${platform}var q=new URLSearchParams(location.search).get("app");` +
    `if(q!==null)q==="0"?sessionStorage.removeItem("${APP_PREVIEW_KEY}"):sessionStorage.setItem("${APP_PREVIEW_KEY}","1");` +
    `if(${info}||${narrow}||sessionStorage.getItem("${APP_PREVIEW_KEY}"))${mark}}catch(e){}`
  );
}

/** 앱 위 왼쪽 로고를 눌렀다. 상권 지도 화면이 열린 분석창을 접어 지도만 보여 준다 (SCRUM-238) */
export const MAP_HOME_EVENT = "ax:map-home";
