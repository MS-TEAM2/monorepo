import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Modal, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { AnimatedSplash } from "./components/AnimatedSplash";
import { DocumentScanner } from "./components/DocumentScanner";
import { WebShell } from "./components/WebShell";
import { WEB_BACKGROUND, webUrl } from "./config";
import { installPushHandlers } from "./lib/push";
import { currentScan, finishScan, subscribeScan } from "./lib/scan-session";

// 움직이는 스플래시가 그려질 때까지 네이티브 스플래시를 그대로 둔다 (AnimatedSplash 가 숨긴다)
void SplashScreen.preventAutoHideAsync().catch(() => {});

/** 웹이 늦거나 실패해도 스플래시가 이보다 오래 남지 않는다 */
const SPLASH_MAX_MS = 8000;

export default function App() {
  const [webReady, setWebReady] = useState(false);
  const [splashDone, setSplashDone] = useState(false);
  const scan = useSyncExternalStore(subscribeScan, currentScan);
  const onWebReady = useCallback(() => setWebReady(true), []);
  const onSplashDone = useCallback(() => setSplashDone(true), []);

  // 푸시 알림을 누르면 그 화면을 연다(iPhone만). 알림 이동 경로는 packages/bridge 의 resolvePushRoute 가 정한다
  useEffect(() => installPushHandlers(), []);

  useEffect(() => {
    const timer = setTimeout(() => setWebReady(true), SPLASH_MAX_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <SafeAreaProvider>
      {/*
        웹을 화면 끝까지(노치·상태 표시줄·홈 바 아래까지) 그린다. 기기마다 다른 안전 영역 높이는 WebShell 이 웹에 알려 주고,
        웹이 그 높이만큼 버튼·탭바를 안쪽에 둔다 (SCRUM-238). 지도는 화면 가장자리까지 깔린다.
      */}
      <View style={{ flex: 1, backgroundColor: WEB_BACKGROUND }}>
        <StatusBar style={scan ? "light" : "dark"} />
        <WebShell url={webUrl} onReady={onWebReady} />
        {!splashDone && <AnimatedSplash ready={webReady} onDone={onSplashDone} />}
      </View>

      {/* 웹이 scanDocument 를 부르면 계약서 스캐너를 전체 화면으로 띄운다 */}
      <Modal
        visible={scan !== null}
        animationType="slide"
        presentationStyle="fullScreen"
        statusBarTranslucent
        // 안드로이드: 아래 내비게이션 영역까지 카메라를 깔고, 버튼은 안전 영역만큼 띄운다(iOS 와 같은 모양)
        navigationBarTranslucent
        onRequestClose={() => {
          if (scan) finishScan(scan.id, []);
        }}
      >
        <SafeAreaProvider>
          {scan && <DocumentScanner key={scan.id} request={scan} onFinish={(images) => finishScan(scan.id, images)} />}
        </SafeAreaProvider>
      </Modal>
    </SafeAreaProvider>
  );
}
