/**
 * 값이 멈췄을 때 한 번만 넘겨주는 장치. 월세 슬라이더처럼 움직이는 동안 매번 무거운 계산·애니메이션을 돌리지 않고,
 * 손을 멈추거나(idleMs 동안 바뀌지 않음) 놓았을 때(flush) 마지막 값만 넘긴다.
 * 같은 값을 연달아 넘기지 않는다.
 */
export type Settler<T> = {
  /** 움직이는 중의 값. idleMs 동안 다음 값이 없으면 onSettle 로 넘긴다 */
  push: (value: T) => void;
  /** 기다리지 않고 지금 넘긴다(손을 놓았을 때). 넘긴 값을 돌려준다. 넘길 값이 없으면 null */
  flush: () => T | null;
  /** 기다리던 값을 버린다(화면을 벗어날 때) */
  cancel: () => void;
  /** 밖에서 값을 정했을 때(버튼 등) 마지막으로 넘긴 값으로 기억해 같은 값을 다시 넘기지 않는다 */
  sync: (value: T) => void;
};

export function createSettler<T>(
  onSettle: (value: T) => void,
  idleMs: number,
  timers: { set: typeof setTimeout; clear: typeof clearTimeout } = { set: setTimeout, clear: clearTimeout },
): Settler<T> {
  let pending: { value: T } | null = null;
  let last: { value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };

  const flush = (): T | null => {
    stop();
    if (!pending) return last ? last.value : null;
    const { value } = pending;
    pending = null;
    if (!last || !Object.is(last.value, value)) {
      last = { value };
      onSettle(value);
    }
    return value;
  };

  return {
    push(value) {
      pending = { value };
      stop();
      timer = timers.set(flush, idleMs);
    },
    flush,
    cancel() {
      stop();
      pending = null;
    },
    sync(value) {
      stop();
      pending = null;
      last = { value };
    },
  };
}
