import type { BridgeRequests } from "@ax/bridge";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { queuePushRoute } from "./push-route";

type RegisterResult = BridgeRequests["registerPush"]["result"];

function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

/**
 * 푸시 권한을 확인하고 Expo 푸시 토큰을 얻는다. iPhone 만 지원한다(Android 는 푸시를 쓰지 않는다).
 * prompt 가 false 면 이미 허용된 때만 토큰을 주고 OS 권한 창을 띄우지 않는다.
 * 토큰을 얻지 못하면(시뮬레이터·네트워크 오류) 예외를 던져 웹이 알림 없이 계속 쓰게 한다.
 */
export async function registerForPush(prompt: boolean): Promise<RegisterResult> {
  if (Platform.OS !== "ios") return { status: "unsupported" };

  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && prompt && permission.canAskAgain) {
    permission = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowBadge: false, allowSound: true },
    });
  }
  if (!permission.granted) return { status: "denied" };

  const token = await Notifications.getExpoPushTokenAsync({ projectId: projectId() });
  return { status: "granted", token: token.data };
}

/** 푸시 권한의 현재 상태. 권한 창은 띄우지 않는다 */
export async function getPushPermission(): Promise<BridgeRequests["getPushPermission"]["result"]> {
  if (Platform.OS !== "ios") return { status: "unsupported" };
  const permission = await Notifications.getPermissionsAsync();
  if (permission.granted) return { status: "granted" };
  return { status: permission.canAskAgain ? "undetermined" : "denied" };
}

/**
 * 알림 수신 설정을 켠다(iPhone 만). 앱이 열려 있을 때는 계약서 결과 알림만 띄우고(정기 알림은 숨김),
 * 알림을 누르면 그 화면으로 이동할 경로를 보관한다. 앱이 꺼져 있다가 알림으로 열린 경우도 처리한다.
 */
export function installPushHandlers(): () => void {
  if (Platform.OS !== "ios") return () => {};

  Notifications.setNotificationHandler({
    // 계약서 결과는 다른 화면을 보고 있어도 알아야 해서 앱이 열려 있을 때도 띄운다. 정기 알림은 띄우지 않는다
    handleNotification: async (notification) => {
      const show = notification.request.content.data?.kind === "contract_result";
      return {
        shouldShowBanner: show,
        shouldShowList: show,
        shouldPlaySound: false,
        shouldSetBadge: false,
      };
    },
  });

  const open = (response: Notifications.NotificationResponse) => {
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    queuePushRoute(response.notification.request.content.data);
    // 같은 응답으로 앱이 다시 열릴 때 또 이동하지 않게 비운다
    void Notifications.clearLastNotificationResponseAsync().catch(() => {});
  };

  const subscription = Notifications.addNotificationResponseReceivedListener(open);
  void Notifications.getLastNotificationResponseAsync()
    .then((response) => {
      if (response) open(response);
    })
    .catch(() => {});
  return () => subscription.remove();
}
