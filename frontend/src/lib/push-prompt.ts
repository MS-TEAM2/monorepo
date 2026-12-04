/**
 * 계약서를 올린 직후 "분석이 끝나면 알려 드릴까요?" 안내를 띄우는 신호 (F18).
 * 안내는 화면이 바뀌어도 사라지지 않도록 전역(layout)의 PushOptIn 이 그린다. 한 번 보여 주면 다시 띄우지 않는다.
 */
import type { AppInfo } from "@ax/bridge";

import { hasAskedForPush, supportsPush } from "@/lib/push";

type Listener = () => void;

let open = false;
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) listener();
}

/** iPhone 앱이고 아직 안내하지 않았을 때만 연다 */
export function offerPushOptIn(info: AppInfo | null): void {
  if (!supportsPush(info) || hasAskedForPush()) return;
  open = true;
  emit();
}

export function closePushOptIn(): void {
  open = false;
  emit();
}

export function isPushOptInOpen(): boolean {
  return open;
}

export function subscribePushOptIn(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
