import { StatusBar } from "expo-status-bar";
import { View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { WebShell } from "./components/WebShell";
import { WEB_BACKGROUND, webUrl } from "./config";

export default function App() {
  return (
    <SafeAreaProvider>
      {/*
        웹을 화면 끝까지(노치·상태 표시줄·홈 바 아래까지) 그린다. 기기마다 다른 안전 영역 높이는 WebShell 이 웹에 알려 주고,
        웹이 그 높이만큼 버튼·탭바를 안쪽에 둔다 (SCRUM-238). 지도는 화면 가장자리까지 깔린다.
      */}
      <View style={{ flex: 1, backgroundColor: WEB_BACKGROUND }}>
        <StatusBar style="dark" />
        <WebShell url={webUrl} />
      </View>
    </SafeAreaProvider>
  );
}
