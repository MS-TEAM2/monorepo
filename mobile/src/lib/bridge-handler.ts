import {
  type AppToWebMessage,
  type BridgeRequests,
  type HapticStyle,
  SCAN_MAX_PAGES,
  type WebToAppMessage,
} from "@ax/bridge";
import * as Haptics from "expo-haptics";
import * as WebBrowser from "expo-web-browser";
import { Linking, Share } from "react-native";

import { configuredApiBaseUrl } from "../config";
import { AUTH_RETURN_URL, isAllowedAuthCallback, isAllowedAuthStart } from "./auth-url-policy";
import { getPushPermission, registerForPush } from "./push";
import { requestScan } from "./scan-session";
import { allowedExternalUrl } from "./url-policy";

type Handlers = {
  [K in keyof BridgeRequests]: (payload: BridgeRequests[K]["payload"]) => Promise<BridgeRequests[K]["result"]>;
};

/** 웹이 요청할 수 있는 네이티브 기능. 요청을 추가하면 packages/bridge 의 BridgeRequests 와 함께 고친다. */
const HAPTICS: Record<HapticStyle, () => Promise<void>> = {
  light: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  medium: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium),
  success: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  warning: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
  error: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error),
};

const handlers: Handlers = {
  async scanDocument({ maxPages, quality }) {
    // 앱의 스캐너 화면(components/DocumentScanner)을 띄우고 닫힐 때까지 기다린다. 취소하면 빈 배열
    const limit = Math.min(maxPages, SCAN_MAX_PAGES);
    const images = await requestScan({ maxPages: limit, quality });
    return { images: images.slice(0, limit) };
  },
  async registerPush({ prompt }) {
    // iPhone 만 푸시를 쓴다. 권한을 묻고 Expo 푸시 토큰을 돌려준다(Android 는 unsupported)
    return registerForPush(prompt);
  },
  async getPushPermission() {
    return getPushPermission();
  },
  async openAppSettings() {
    // 거부한 알림 권한은 앱이 다시 물을 수 없어 OS 설정 화면으로 보낸다
    await Linking.openSettings();
    return { opened: true };
  },
  async haptic({ style }) {
    await HAPTICS[style]();
    return { done: true };
  },
  async share({ message, url, title }) {
    const result = await Share.share({ message: url ? `${message}\n${url}` : message, url, title });
    return { shared: result.action === Share.sharedAction };
  },
  async openExternal({ url }) {
    const external = allowedExternalUrl(url);
    if (!external) throw new Error("허용하지 않는 주소입니다.");
    await Linking.openURL(external);
    return { opened: true };
  },
  async openAuthSession({ url, returnUrl, timeoutMs }) {
    if (!isAllowedAuthStart(url, configuredApiBaseUrl())) throw new Error("허용하지 않는 로그인 주소입니다.");
    if (returnUrl !== AUTH_RETURN_URL) throw new Error("허용하지 않는 로그인 복귀 주소입니다.");

    let timeout: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      WebBrowser.openAuthSessionAsync(url, returnUrl),
      new Promise<{ type: "timeout" }>((resolve) => {
        timeout = setTimeout(() => resolve({ type: "timeout" }), timeoutMs);
      }),
    ]).finally(() => {
      if (timeout) clearTimeout(timeout);
    });

    if (result.type === "timeout") {
      WebBrowser.dismissAuthSession();
      return { type: "timeout" };
    }
    if (result.type === "cancel" || result.type === "dismiss") return { type: result.type };
    if (result.type !== "success") throw new Error("로그인 브라우저 응답을 확인할 수 없습니다.");

    if (!isAllowedAuthCallback(result.url)) {
      throw new Error("허용하지 않는 로그인 복귀 주소입니다.");
    }
    return { type: "success", url: new URL(result.url).href };
  },
};

export async function handleBridgeMessage(message: WebToAppMessage): Promise<AppToWebMessage> {
  try {
    const handler = handlers[message.type] as (payload: unknown) => Promise<unknown>;
    return { id: message.id, ok: true, result: await handler(message.payload) };
  } catch (error) {
    return { id: message.id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
