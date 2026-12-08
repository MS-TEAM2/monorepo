import {
  APP_USER_AGENT_NAME,
  BRIDGE_VERSION,
  parseWebToAppMessage,
  toInjectedAppInfo,
  toInjectedResponse,
} from "@ax/bridge";
import { type ComponentRef, useCallback, useEffect, useRef, useState } from "react";
import { AppState, BackHandler, Linking, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from "react-native-webview";
import type { ShouldStartLoadRequest } from "react-native-webview/lib/WebViewTypes";

import { appVersion, WEB_BACKGROUND } from "../config";
import { handleBridgeMessage } from "../lib/bridge-handler";
import {
  ALIVE_REPLY_MS,
  isPageAliveMessage,
  isPageReadyMessage,
  pageAliveScript,
  pageReadyScript,
  shouldCheckAlive,
} from "../lib/page-ready";
import { routeToUrl, subscribePushRoute, takePushRoute } from "../lib/push-route";
import { safeAreaScript } from "../lib/safe-area";
import { decideNavigation } from "../lib/url-policy";
import { ErrorScreen } from "./ErrorScreen";

const injectedAppInfo = toInjectedAppInfo({
  platform: Platform.OS === "ios" ? "ios" : "android",
  appVersion,
  bridgeVersion: BRIDGE_VERSION,
});
const injectedPageReady = pageReadyScript();

export function WebShell({
  url,
  onReady,
}: {
  url: string;
  /** 첫 화면이 준비됐거나(DOMContentLoaded) 다 불러왔거나 불러오지 못했을 때. 여러 번 올 수 있다. 스플래시를 걷는 데 쓴다 */
  onReady?: () => void;
}) {
  const webView = useRef<ComponentRef<typeof WebView>>(null);
  const canGoBack = useRef(false);
  const pageReady = useRef(false);
  const [failed, setFailed] = useState(false);
  // 웹뷰를 새로 만들어 처음부터 다시 불러올 때 올린다. 프로세스가 죽은 웹뷰의 흰 화면을 되살린다 (SCRUM-383)
  const [generation, setGeneration] = useState(0);
  const aliveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hiddenAt = useRef<number | null>(null);
  // 기기 안전 영역(노치·홈 바). 화면이 돌거나 크기가 바뀌면 새 값이 온다
  const insets = useSafeAreaInsets();
  const insetsScript = safeAreaScript(insets);

  // 이미 띄운 페이지에도 바뀐 안전 영역을 바로 알린다 (처음 불러올 때는 injectedJavaScriptBeforeContentLoaded 가 넣는다)
  useEffect(() => {
    webView.current?.injectJavaScript(insetsScript);
  }, [insetsScript]);

  // 알림을 눌러 연 화면으로 이동한다. 앱이 꺼져 있다가 열렸다면 첫 화면이 준비될 때까지 기다린다
  const openPushRoute = useCallback(() => {
    const path = takePushRoute();
    if (!path) return;
    webView.current?.injectJavaScript(`window.location.assign(${JSON.stringify(routeToUrl(url, path))});true;`);
  }, [url]);

  useEffect(
    () =>
      subscribePushRoute(() => {
        if (pageReady.current) openPushRoute();
      }),
    [openPushRoute],
  );

  const reloadDeadWebView = useCallback(() => {
    pageReady.current = false;
    canGoBack.current = false;
    setGeneration((value) => value + 1);
  }, []);

  // 앱이 오래 가려져 있다가 돌아오면 웹이 살아 있는지 확인하고, 답이 없으면 다시 불러온다 (흰 화면 방지)
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        if (hiddenAt.current === null) hiddenAt.current = Date.now();
        return;
      }
      const checkAlive = shouldCheckAlive(hiddenAt.current, Date.now());
      hiddenAt.current = null;
      if (!checkAlive || failed) return;
      if (aliveTimer.current) clearTimeout(aliveTimer.current);
      aliveTimer.current = setTimeout(reloadDeadWebView, ALIVE_REPLY_MS);
      webView.current?.injectJavaScript(pageAliveScript());
    });
    return () => {
      subscription.remove();
      if (aliveTimer.current) clearTimeout(aliveTimer.current);
    };
  }, [failed, reloadDeadWebView]);

  // 안드로이드 뒤로 가기: 웹 페이지 기록이 있으면 웹에서 뒤로, 없으면 앱 종료(기본 동작)
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!canGoBack.current) return false;
      webView.current?.goBack();
      return true;
    });
    return () => subscription.remove();
  }, []);

  const onNavigationStateChange = (state: WebViewNavigation) => {
    canGoBack.current = state.canGoBack;
  };

  // 외부 주소는 허용한 스킴만 OS로 열고, 나머지는 웹뷰와 OS 모두에서 차단한다.
  const onShouldStartLoadWithRequest = (request: ShouldStartLoadRequest) => {
    const decision = decideNavigation(request.url, url);
    if (decision.kind === "webview") return true;
    if (decision.kind === "external") Linking.openURL(decision.url).catch(() => {});
    return false;
  };

  const onMessage = async (event: WebViewMessageEvent) => {
    if (isPageAliveMessage(event.nativeEvent.data)) {
      if (aliveTimer.current) clearTimeout(aliveTimer.current);
      aliveTimer.current = null;
      return;
    }
    // 첫 화면이 준비되면(DOMContentLoaded) 웹폰트·이미지를 다 받기 전에도 스플래시를 걷는다 (SCRUM-367)
    if (isPageReadyMessage(event.nativeEvent.data)) {
      pageReady.current = true;
      openPushRoute();
      onReady?.();
      return;
    }
    const message = parseWebToAppMessage(event.nativeEvent.data);
    if (!message) return;
    const response = await handleBridgeMessage(message);
    webView.current?.injectJavaScript(toInjectedResponse(response));
  };

  useEffect(() => {
    if (failed) onReady?.();
  }, [failed, onReady]);

  // 다시 시도하면 WebView 를 새로 만들어 처음부터 불러온다
  if (failed) {
    return (
      <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom }}>
        <ErrorScreen onRetry={() => setFailed(false)} />
      </View>
    );
  }

  return (
    <WebView
      key={generation}
      ref={webView}
      source={{ uri: url }}
      style={{ flex: 1, backgroundColor: WEB_BACKGROUND }}
      applicationNameForUserAgent={`${APP_USER_AGENT_NAME}/${appVersion}`}
      // 앱 정보·안전 영역 높이·첫 화면 준비 신호를 페이지가 그려지기 전에 넣는다. 페이지를 옮길 때마다 다시 실행된다
      injectedJavaScriptBeforeContentLoaded={`${injectedAppInfo}\n${insetsScript}\n${injectedPageReady}`}
      // iOS 가 안전 영역만큼 웹 내용을 스스로 밀어내지 않게 한다. 여백은 웹이 --app-safe-* 로 직접 둔다
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      onMessage={onMessage}
      onNavigationStateChange={onNavigationStateChange}
      // 안드로이드는 불러오기 전 스크립트가 늦게 도는 경우가 있어, 다 불러온 뒤에도 안전 영역 높이를 한 번 더 넣는다.
      // 준비 신호가 오지 않았을 때도 여기서 스플래시를 걷는다
      onLoadEnd={() => {
        webView.current?.injectJavaScript(insetsScript);
        onReady?.();
      }}
      onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
      onOpenWindow={({ nativeEvent }) => {
        const decision = decideNavigation(nativeEvent.targetUrl, url);
        if (decision.kind === "external") Linking.openURL(decision.url).catch(() => {});
      }}
      onError={() => setFailed(true)}
      // OS 가 메모리를 확보하려고 웹뷰 프로세스를 끝내면 흰 화면만 남는다. 새로 만들어 다시 불러온다 (iOS / 안드로이드)
      onContentProcessDidTerminate={reloadDeadWebView}
      onRenderProcessGone={reloadDeadWebView}
      // 웹 화면을 앱처럼: 확대·늘어나는 스크롤 끄기, 당겨서 새로고침
      allowsBackForwardNavigationGestures
      pullToRefreshEnabled
      bounces={false}
      setBuiltInZoomControls={false}
      overScrollMode="never"
      // <input type="file"> 업로드는 기본으로 된다. 웹 페이지가 기기 파일을 직접 읽는 것은 막는다.
      // 계약서 촬영(capture)은 iOS 는 app.json 의 NSCameraUsageDescription, 안드로이드는 CAMERA 권한이 있어야 열린다.
      allowFileAccess={false}
      // 상권 지도 `내 위치` 버튼(navigator.geolocation). 안드로이드 웹뷰는 기본으로 꺼져 있다
      geolocationEnabled
      // 동영상을 전체 화면으로 강제하지 않고 페이지 안에서 재생
      mediaPlaybackRequiresUserAction={false}
      allowsInlineMediaPlayback
      // 로그인 쿠키를 앱 재시작 후에도 유지
      sharedCookiesEnabled
      thirdPartyCookiesEnabled={false}
      // 허용 목록 밖 URL을 WebView가 OS로 직접 넘기지 않게 모두 콜백에서 판정한다.
      originWhitelist={["*"]}
    />
  );
}
