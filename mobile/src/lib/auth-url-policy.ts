import { allowedExternalUrl } from "./url-policy";

export const AUTH_RETURN_URL = "axservice://auth/callback";

/** 웹뷰 브리지 요청 중 A26 소셜 로그인 시작 주소만 시스템 브라우저로 허용한다. */
export function isAllowedAuthStart(url: string, apiBaseUrl: string | undefined): boolean {
  const start = allowedExternalUrl(url);
  const configured = allowedExternalUrl(apiBaseUrl ?? "");
  if (!start || !configured) return false;
  try {
    const parsed = new URL(start);
    const api = new URL(configured);
    return (
      api.protocol === "https:" &&
      api.pathname === "/" &&
      !api.search &&
      !api.hash &&
      parsed.origin === api.origin &&
      parsed.protocol === "https:" &&
      /^\/api\/v1\/auth\/(google|kakao)\/start$/.test(parsed.pathname) &&
      parsed.searchParams.getAll("client").length === 1 &&
      parsed.searchParams.get("client") === "app" &&
      parsed.searchParams.getAll("code_challenge").length === 1 &&
      /^[A-Za-z0-9_-]{43}$/.test(parsed.searchParams.get("code_challenge") ?? "")
    );
  } catch {
    return false;
  }
}

export function isAllowedAuthCallback(url: string): boolean {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}` === AUTH_RETURN_URL;
  } catch {
    return false;
  }
}
