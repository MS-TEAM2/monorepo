/**
 * 웹뷰 안에서 열지, 밖(기본 브라우저·다른 앱)으로 보낼지 정한다.
 * React Native 에 의존하지 않는 순수 함수만 둔다 (vitest 로 테스트).
 */

export type NavigationDecision = { kind: "webview" } | { kind: "external"; url: string } | { kind: "blocked" };

function parsedUrl(raw: string): URL | null {
  if (!raw || raw !== raw.trim()) return null;
  for (let index = 0; index < raw.length; index += 1) {
    const code = raw.charCodeAt(index);
    if (code < 32 || code === 127) return null;
  }
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** OS로 넘길 수 있는 주소만 정규화해 반환한다. 내부·임의 앱 스킴은 거부한다. */
export function allowedExternalUrl(raw: string): string | null {
  const url = parsedUrl(raw);
  if (!url || url.username || url.password) return null;
  if (url.protocol === "https:") return url.hostname ? url.href : null;
  if (["tel:", "mailto:", "sms:"].includes(url.protocol)) {
    return !url.host && url.pathname ? url.href : null;
  }
  return null;
}

/** 같은 출처만 웹뷰에 남기고, 허용된 외부 주소만 OS로 연다. */
export function decideNavigation(raw: string, webUrl: string): NavigationDecision {
  const url = parsedUrl(raw);
  const web = parsedUrl(webUrl);
  if (!url || !web || !["https:", "http:"].includes(web.protocol) || web.username || web.password) {
    return { kind: "blocked" };
  }
  if (url.protocol === "about:" && ["blank", "srcdoc"].includes(url.pathname) && !url.search) {
    return { kind: "webview" };
  }
  // 계약서 PDF 미리보기 iframe은 우리 웹이 만든 blob 주소를 쓴다.
  if (url.protocol === "blob:" && url.origin === web.origin) return { kind: "webview" };
  if (["https:", "http:"].includes(url.protocol) && url.origin === web.origin && !url.username && !url.password) {
    return { kind: "webview" };
  }
  const external = allowedExternalUrl(raw);
  return external ? { kind: "external", url: external } : { kind: "blocked" };
}

/**
 * Expo 개발 서버 주소(hostUri, 예: "192.168.0.10:8081")에서 호스트만 뽑아 웹 개발 서버 주소를 만든다.
 * 휴대폰에서 localhost 는 휴대폰 자신이므로 PC의 네트워크 주소가 필요하다.
 */
export function devWebUrl(hostUri: string | undefined, port: number): string | null {
  if (!hostUri) return null;
  const host = hostUri.split(":")[0];
  return host ? `http://${host}:${port}` : null;
}
