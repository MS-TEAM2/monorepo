/**
 * 웹이 요청한 문서 스캔 한 번. 브리지 처리기(bridge-handler)는 요청을 올리고 결과를 기다리고,
 * 앱 화면(App → DocumentScanner)은 요청이 있으면 스캐너를 띄웠다가 끝나면 결과를 돌려준다.
 * 한 번에 하나만 연다. 이미 열려 있으면 앞의 요청을 취소(빈 결과)한다.
 */

export type ScanRequest = {
  id: number;
  maxPages: number;
  /** JPEG 화질 0–100 */
  quality: number;
};

type Pending = ScanRequest & { resolve: (images: string[]) => void };

let current: Pending | null = null;
/** 화면이 읽는 값. 바뀔 때만 새 객체라 useSyncExternalStore 에 그대로 쓸 수 있다 */
let snapshot: ScanRequest | null = null;
let nextId = 1;
const listeners = new Set<() => void>();

const notify = () => {
  snapshot = current ? { id: current.id, maxPages: current.maxPages, quality: current.quality } : null;
  listeners.forEach((listener) => listener());
};

export function requestScan(options: { maxPages: number; quality: number }): Promise<string[]> {
  current?.resolve([]);
  return new Promise((resolve) => {
    current = { id: nextId++, ...options, resolve };
    notify();
  });
}

/** 스캐너를 닫는다. 취소면 빈 배열을 넘긴다 */
export function finishScan(id: number, images: string[]): void {
  if (!current || current.id !== id) return;
  const { resolve } = current;
  current = null;
  notify();
  resolve(images);
}

export function currentScan(): ScanRequest | null {
  return snapshot;
}

export function subscribeScan(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
