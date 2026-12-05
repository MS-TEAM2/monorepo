/**
 * 웹(frontend)과 앱(mobile) 웹뷰 사이의 메시지 계약.
 *
 * - 웹 → 앱: window.ReactNativeWebView.postMessage(JSON) 로 요청을 보낸다.
 * - 앱 → 웹: window[WEB_RECEIVE_FUNCTION](응답) 을 호출해 결과를 돌려준다.
 * - 앱은 페이지가 뜨기 전에 window[APP_INFO_GLOBAL] 에 앱 정보를 넣어 둔다.
 *
 * 요청을 추가할 때는 BridgeRequests 에 한 줄 추가하고, 앱의 처리기(mobile/src/lib/bridge-handler.ts)를 함께 고친다.
 * 이 파일은 웹과 앱이 함께 쓰므로 브라우저·React Native 전용 API를 쓰지 않는다.
 */

/** 앱과 웹이 서로 다른 버전일 때(앱은 스토어 심사로 늦게 배포된다) 기능 지원 여부를 판단하는 번호. */
export const BRIDGE_VERSION = 5;

/** 이 번호부터 scanDocument·haptic 을 지원한다 */
export const NATIVE_SCAN_BRIDGE_VERSION = 3;

/** 이 번호부터 registerPush(푸시 알림 권한·토큰)를 지원한다. 구버전 앱에는 알림 안내를 보여 주지 않는다 */
export const NATIVE_PUSH_BRIDGE_VERSION = 4;

/** 이 번호부터 getPushPermission·openAppSettings 를 지원한다. 구버전 앱은 알림 상태를 알 수 없다 */
export const NATIVE_PUSH_SETTINGS_BRIDGE_VERSION = 5;

/** 앱이 웹뷰 User-Agent 끝에 붙이는 이름. 예: "... AXApp/0.1.0" */
export const APP_USER_AGENT_NAME = "AXApp";

/** 앱 정보가 들어 있는 전역 변수 이름 */
export const APP_INFO_GLOBAL = "__AX_APP__";

/** 앱이 응답을 전달할 때 호출하는 웹의 전역 함수 이름 */
export const WEB_RECEIVE_FUNCTION = "__axBridgeReceive";

export type AppPlatform = "ios" | "android";

export type AppInfo = {
  platform: AppPlatform;
  appVersion: string;
  bridgeVersion: number;
};

/** 요청 종류별 입력(payload)과 결과(result) */
export type BridgeRequests = {
  /** OS 공유 시트 열기 */
  share: {
    payload: { message: string; url?: string; title?: string };
    result: { shared: boolean };
  };
  /** 외부 브라우저·다른 앱으로 열기 (tel:, mailto: 포함) */
  openExternal: {
    payload: { url: string };
    result: { opened: boolean };
  };
  /** 시스템 인증 브라우저를 열고 지정한 앱 콜백 주소에서 결과를 돌려준다. */
  openAuthSession: {
    payload: { url: string; returnUrl: string; timeoutMs: number };
    result: { type: "success"; url: string } | { type: "cancel" | "dismiss" | "timeout" };
  };
  /**
   * 앱의 계약서 스캐너 화면(expo-camera)으로 계약서를 찍는다. A4 안내 테두리 안만 잘라 낸다.
   * 이미지는 JPEG base64 로 돌려준다. 취소하면 images 가 빈 배열이다. (bridgeVersion 3+)
   */
  scanDocument: {
    payload: { maxPages: number; quality: number };
    result: { images: string[] };
  };
  /**
   * 푸시 알림 토큰을 돌려준다. prompt 가 true 면 아직 묻지 않은 권한을 OS 에 요청하고, false 면 이미
   * 허용된 때만 토큰을 준다(로그인할 때 조용히 다시 등록하는 용도). iPhone 앱에서만 granted 를 돌려주고
   * Android 는 푸시를 쓰지 않으므로 unsupported 다. 허용하지 않았으면 denied. (bridgeVersion 4+)
   */
  registerPush: {
    payload: { prompt: boolean };
    result: { status: "granted"; token: string } | { status: "denied" | "unsupported" };
  };
  /**
   * 푸시 알림 권한의 현재 상태. 권한 창은 띄우지 않는다. 아직 묻지 않았으면 undetermined, 거부했으면 denied
   * (iOS 는 거부하면 앱이 다시 물을 수 없어 설정 앱에서 켜야 한다). Android 는 unsupported. (bridgeVersion 5+)
   */
  getPushPermission: {
    payload: Record<string, never>;
    result: { status: "granted" | "denied" | "undetermined" | "unsupported" };
  };
  /** 이 앱의 OS 설정 화면을 연다. 거부한 알림 권한을 켜러 갈 때 쓴다. (bridgeVersion 5+) */
  openAppSettings: {
    payload: Record<string, never>;
    result: { opened: boolean };
  };
  /** 짧은 진동. 단계 완료·오류 같은 순간에만 쓴다. (bridgeVersion 3+) */
  haptic: {
    payload: { style: HapticStyle };
    result: { done: boolean };
  };
};

export const HAPTIC_STYLES = ["light", "medium", "success", "warning", "error"] as const;
export type HapticStyle = (typeof HAPTIC_STYLES)[number];

/** 스캔 한 번에 받을 수 있는 최대 쪽수. 계약서 업로드 최대 쪽수(10)와 같다 */
export const SCAN_MAX_PAGES = 10;

export type BridgeRequestType = keyof BridgeRequests;

export type WebToAppMessage = {
  [K in BridgeRequestType]: { id: string; type: K; payload: BridgeRequests[K]["payload"] };
}[BridgeRequestType];

export type AppToWebMessage = { id: string; ok: true; result: unknown } | { id: string; ok: false; error: string };

const REQUEST_TYPES: readonly BridgeRequestType[] = [
  "share",
  "openExternal",
  "openAuthSession",
  "scanDocument",
  "haptic",
  "registerPush",
  "getPushPermission",
  "openAppSettings",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function isValidPayload(type: BridgeRequestType, payload: unknown): boolean {
  if (!isRecord(payload)) return false;
  switch (type) {
    case "share":
      return typeof payload.message === "string" && isOptionalString(payload.url) && isOptionalString(payload.title);
    case "openExternal":
      return typeof payload.url === "string";
    case "openAuthSession":
      return (
        typeof payload.url === "string" &&
        typeof payload.returnUrl === "string" &&
        typeof payload.timeoutMs === "number" &&
        Number.isSafeInteger(payload.timeoutMs) &&
        payload.timeoutMs > 0 &&
        payload.timeoutMs <= 5 * 60_000
      );
    case "scanDocument":
      return (
        Number.isSafeInteger(payload.maxPages) &&
        (payload.maxPages as number) >= 1 &&
        (payload.maxPages as number) <= SCAN_MAX_PAGES &&
        typeof payload.quality === "number" &&
        payload.quality >= 10 &&
        payload.quality <= 100
      );
    case "registerPush":
      return typeof payload.prompt === "boolean";
    case "getPushPermission":
    case "openAppSettings":
      return true;
    case "haptic":
      return typeof payload.style === "string" && (HAPTIC_STYLES as readonly string[]).includes(payload.style);
  }
}

/**
 * 웹에서 온 문자열을 검증해 요청으로 바꾼다. 형식이 틀리면 null.
 * 웹뷰 안의 페이지가 보낸 값은 신뢰하지 않고 항상 이 함수를 거친다.
 */
export function parseWebToAppMessage(raw: string): WebToAppMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data) || typeof data.id !== "string" || typeof data.type !== "string") return null;
  const type = data.type as BridgeRequestType;
  if (!REQUEST_TYPES.includes(type) || !isValidPayload(type, data.payload)) return null;
  return data as WebToAppMessage;
}

/** 앱이 웹뷰에 주입할 JS 코드. 응답을 JSON 으로 직렬화해 웹의 수신 함수에 넘긴다. */
export function toInjectedResponse(message: AppToWebMessage): string {
  return `window.${WEB_RECEIVE_FUNCTION} && window.${WEB_RECEIVE_FUNCTION}(${JSON.stringify(message)}); true;`;
}

/** 앱이 페이지 로드 전에 주입할 JS 코드. 앱 정보를 전역 변수에 넣는다. */
export function toInjectedAppInfo(info: AppInfo): string {
  return `window.${APP_INFO_GLOBAL} = ${JSON.stringify(info)}; true;`;
}

/** 정기 알림 topic 별로 여는 화면. 서버는 주소를 보내지 않고 이 허용 목록에서만 경로를 만든다 */
const PUSH_TOPIC_ROUTES: Readonly<Record<string, string>> = {
  explore: "/explore",
  diagnose: "/diagnose",
  report: "/report",
  guide: "/guide",
  policy: "/policy",
  contract: "/contract",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 푸시 알림의 data 를 웹 안에서 열 경로로 바꾼다. 알 수 없는 종류나 형식이 틀린 값은 null.
 * 서버는 주소를 보내지 않고 종류와 계약 ID 만 보낸다. 경로는 여기서 만들어 우리 화면만 열린다.
 * - 계약서 분석 완료 → 조건 확인(/contract/review?id=), 실패 → 계약서 올리기(/contract)
 * - 정기 알림 → topic 에 맞는 기능 화면, 모르는 topic 이면 홈(/)
 */
export function resolvePushRoute(data: unknown): string | null {
  if (!isRecord(data)) return null;
  if (data.kind === "hourly_reminder") {
    // 정기 알림은 시각마다 어울리는 기능 화면으로 간다. 모르는 topic(새 서버·옛 앱)은 홈이다
    return typeof data.topic === "string" && Object.hasOwn(PUSH_TOPIC_ROUTES, data.topic)
      ? PUSH_TOPIC_ROUTES[data.topic]!
      : "/";
  }
  if (data.kind !== "contract_result") return null;
  if (data.result === "failed") return "/contract";
  if (data.result === "completed" && typeof data.contract_id === "string" && UUID.test(data.contract_id)) {
    return `/contract/review?id=${data.contract_id}`;
  }
  return null;
}
