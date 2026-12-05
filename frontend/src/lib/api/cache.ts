/**
 * 조회(GET) 응답을 메모리에 잠깐 둔다 (SCRUM-380). 마이페이지처럼 자주 다시 여는 화면이 매번 스켈레톤을 띄우고
 * 같은 데이터를 다시 받지 않게 한다.
 * - 브라우저 저장소에 쓰지 않는다. 탭을 닫거나 새로고침하면 사라진다.
 * - 키에 세션 토큰을 넣어 다른 계정의 응답을 돌려주지 않는다.
 * - 내용을 바꾸는 요청(POST·PUT·PATCH·DELETE)이 끝나면 전부 비운다. 어떤 데이터가 영향을 받는지 따로 따지지 않는다.
 * - 비우기 전에 시작한 조회의 늦은 응답은 저장하지 않는다(generation).
 */
type Entry = { data: unknown; at: number };

const entries = new Map<string, Entry>();
let generation = 0;

export function apiCacheKey(token: string | null, path: string, search: string): string {
  return `${token ?? ""}\n${path}?${search}`;
}

export function apiCacheGeneration(): number {
  return generation;
}

/** 시간과 상관없이 저장해 둔 응답. 화면이 처음 그릴 때 스켈레톤 대신 보여 줄 때 쓴다 */
export function readApiCache(key: string): { data: unknown; ageMs: number } | null {
  const entry = entries.get(key);
  return entry ? { data: entry.data, ageMs: Date.now() - entry.at } : null;
}

export function storeApiCache(key: string, data: unknown, startedAt: number): void {
  if (startedAt !== generation) return;
  entries.set(key, { data, at: Date.now() });
}

/** 저장해 둔 응답을 모두 비운다. 내용을 바꾸는 요청·로그아웃·인증 만료 뒤에 부른다 */
export function clearApiCache(): void {
  generation += 1;
  entries.clear();
}
