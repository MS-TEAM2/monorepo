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

type TimerId = ReturnType<typeof setTimeout>;

export type SettlerTimers = {
  set: (fn: () => void, ms: number) => TimerId;
  clear: (id: TimerId) => void;
};

/**
 * setTimeout·clearTimeout 을 객체에 그대로 담아 timers.set(...) 으로 부르면 브라우저에서 "Illegal invocation" 이 난다
 * (window 가 아닌 객체 위에서 불리기 때문). 화살표 함수로 감싸 전역 함수로 부른다.
 */
const defaultTimers: SettlerTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id),
};

export function createSettler<T>(
  onSettle: (value: T) => void,
  idleMs: number,
  timers: SettlerTimers = defaultTimers,
): Settler<T> {
  let timer: TimerId | null = null;
  let pending: { value: T } | null = null;
  let last: { value: T } | null = null;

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
