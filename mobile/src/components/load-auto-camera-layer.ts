import { TurboModuleRegistry } from "react-native";

import type { AutoCameraLayer } from "./AutoCameraLayer";

type AutoCameraLayerComponent = typeof AutoCameraLayer;

/**
 * 자동 촬영용 카메라 층(react-native-vision-camera)을 불러온다 (SCRUM-386).
 * 이 라이브러리는 네이티브 모듈이라 Expo Go 나 이전에 빌드한 앱에는 없다. 그럴 때는 null 을 돌려줘
 * 스캐너가 기존 카메라(expo-camera, 직접 촬영)로 그대로 동작하게 한다. 불러오다 실패해도 앱이 죽지 않는다.
 */
export function loadAutoCameraLayer(): AutoCameraLayerComponent | null {
  try {
    if (TurboModuleRegistry.get("NitroModules") == null) return null;
    // 네이티브 모듈이 없는 환경에서는 이 파일을 평가하는 것만으로 오류가 나므로 필요할 때 불러온다
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require("./AutoCameraLayer") as { AutoCameraLayer: AutoCameraLayerComponent }).AutoCameraLayer;
  } catch {
    return null;
  }
}
