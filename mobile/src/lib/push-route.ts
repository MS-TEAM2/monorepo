/**
 * 알림을 눌렀을 때 열 웹 경로를 웹뷰에 전달하는 보관함.
 * 앱이 꺼져 있다가 알림으로 열리면 웹이 준비되기 전에 경로가 정해지므로, 웹뷰가 준비될 때까지 들고 있는다.
 * 경로는 packages/bridge 의 resolvePushRoute 가 검증한 우리 화면만 받는다. React Native 에 의존하지 않는다 (vitest).
 */
import { resolvePushRoute } from "@ax/bridge";

type Listener = () => void;

let pending: string | null = null;
const listeners = new Set<Listener>();

/** 알림 data 를 검증해 열 경로로 보관한다. 알 수 없는 알림은 무시한다 */
export function queuePushRoute(data: unknown): void {
  const path = resolvePushRoute(data);
  if (!path) return;
  pending = path;
  for (const listener of listeners) listener();
}

/** 보관한 경로를 꺼내고 비운다. 없으면 null */
export function takePushRoute(): string | null {
  const path = pending;
  pending = null;
  return path;
}

export function subscribePushRoute(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 웹 주소(웹뷰가 띄운 origin)에 경로를 붙인다. 항상 같은 origin 이다 */
export function routeToUrl(base: string, path: string): string {
  return new URL(path, base).href;
}
