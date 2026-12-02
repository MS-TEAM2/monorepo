/**
 * 앱(웹뷰) 네이티브 기능 래퍼. 브라우저에서는 대체 동작을 쓴다 (frontend/AGENTS.md 앱 대응).
 * - 문서 스캔: 앱 bridgeVersion 3 이상에서만. 브라우저는 <input capture> 카메라를 그대로 쓴다.
 * - 진동: 앱은 네이티브 햅틱, 브라우저는 navigator.vibrate (안드로이드 크롬만 동작, iOS 사파리는 무시).
 */
import { type AppInfo, type HapticStyle, NATIVE_SCAN_BRIDGE_VERSION, SCAN_MAX_PAGES } from "@ax/bridge";

import { callApp, getAppInfo, isInApp } from "@/lib/bridge";

/** 스캔 화질(0–100). 계약서 글자 인식에 충분하면서 파일당 10MB 를 넘지 않는 값 */
export const SCAN_QUALITY = 70;
/** 사용자가 스캐너에서 여러 장을 찍는 시간을 넉넉히 기다린다 */
const SCAN_TIMEOUT_MS = 10 * 60_000;

export function supportsNativeScan(info: AppInfo | null): boolean {
  return info !== null && info.bridgeVersion >= NATIVE_SCAN_BRIDGE_VERSION;
}

/** base64(JPEG) → File. 이름은 찍은 순서대로 `계약서-스캔-1.jpg` */
export function scannedImageToFile(base64: string, index: number, now = Date.now()): File {
  const clean = base64.replace(/^data:[^,]+,/, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], `계약서-스캔-${index + 1}.jpg`, { type: "image/jpeg", lastModified: now });
}

/** 앱 문서 스캐너를 연다. 취소하면 빈 배열 */
export async function scanContractPages(maxPages = SCAN_MAX_PAGES): Promise<File[]> {
  const { images } = await callApp(
    "scanDocument",
    { maxPages: Math.min(Math.max(1, maxPages), SCAN_MAX_PAGES), quality: SCAN_QUALITY },
    { timeoutMs: SCAN_TIMEOUT_MS },
  );
  const now = Date.now();
  return images.map((image, index) => scannedImageToFile(image, index, now));
}

const VIBRATION: Record<HapticStyle, number | number[]> = {
  light: 8,
  medium: 14,
  success: [10, 40, 18],
  warning: [20, 60, 20],
  error: [30, 50, 30, 50, 30],
};

/** 짧은 진동. 실패해도 화면 흐름을 막지 않는다 */
export function haptic(style: HapticStyle): void {
  try {
    if (isInApp()) {
      if (supportsNativeScan(getAppInfo())) void callApp("haptic", { style }, { timeoutMs: 2_000 }).catch(() => {});
      return;
    }
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function")
      navigator.vibrate(VIBRATION[style]);
  } catch {
    // 진동은 꾸밈이라 무시한다
  }
}
