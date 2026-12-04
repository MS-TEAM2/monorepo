/**
 * 화면·단계를 옮기면 문서 맨 위에서 시작한다 (SCRUM-331).
 * 같은 화면 안에서 단계만 바뀌면(진단 입력 1→2단계) 브라우저가 스크롤을 그대로 두고, 내용 높이가 줄면 살짝 내려간 채로 남는다.
 */

type Scroller = Pick<Window, "scrollTo">;

/** 문서를 맨 위로 바로 올린다. 새 화면이 미끄러져 들어오므로 스크롤은 애니메이션 없이 옮긴다 */
export function scrollPageTop(win: Scroller = window): void {
  win.scrollTo({ top: 0, left: 0, behavior: "instant" });
}

/**
 * 기억한 위치로 문서를 올린다(SCRUM-379). 데이터를 받은 뒤에 화면 높이가 늘어나므로, 아직 그 위치까지 내려갈 수 없으면
 * 짧게 몇 번 다시 시도한다.
 */
export function restoreScroll(
  top: number,
  win: Pick<Window, "scrollTo" | "scrollY" | "innerHeight" | "document"> = window,
  setTimer: (callback: () => void, ms: number) => unknown = setTimeout,
): void {
  const maxAttempts = 6;
  let attempt = 0;
  const run = () => {
    win.scrollTo({ top, left: 0, behavior: "instant" });
    attempt += 1;
    const reached = Math.abs(win.scrollY - top) < 2;
    if (!reached && attempt < maxAttempts) setTimer(run, 120);
  };
  run();
}

/**
 * 새 화면을 그릴 때 맨 위로 올릴지. 첫 화면(정적 HTML)은 브라우저가 정한 위치(주소의 #앵커 등)를 따르고,
 * 뒤로·앞으로 가기는 보던 위치로 돌아가야 하므로 그대로 둔다
 */
export function shouldScrollOnEnter({
  firstPaint,
  fromHistory,
}: {
  firstPaint: boolean;
  fromHistory: boolean;
}): boolean {
  return !firstPaint && !fromHistory;
}

let historyNavigation = false;

/** 뒤로·앞으로 가기(popstate)가 일어났다고 기록한다 */
export function markHistoryNavigation(): void {
  historyNavigation = true;
}

/** 이번 화면 이동이 뒤로·앞으로 가기였는지 꺼내고 지운다 */
export function takeHistoryNavigation(): boolean {
  const value = historyNavigation;
  historyNavigation = false;
  return value;
}
