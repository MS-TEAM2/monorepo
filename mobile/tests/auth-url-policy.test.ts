import { describe, expect, it } from "vitest";

import { AUTH_RETURN_URL, isAllowedAuthCallback, isAllowedAuthStart } from "../src/lib/auth-url-policy";

const challenge = "A".repeat(43);
const API = "https://api.example.com";

describe("시스템 로그인 주소 허용 정책", () => {
  it.each(["google", "kakao"])("지금 웹이 보내는 A26 app 시작 주소를 허용한다: %s", (provider) => {
    const url = new URL(`https://api.example.com/api/v1/auth/${provider}/start`);
    url.search = new URLSearchParams({ client: "app", code_challenge: challenge }).toString();
    expect(isAllowedAuthStart(url.href, API)).toBe(true);
  });

  it("A26의 선택값 terms_version이 있어도 허용한다", () => {
    const url = new URL("https://api.example.com/api/v1/auth/google/start");
    url.search = new URLSearchParams({ client: "app", code_challenge: challenge, terms_version: "v1" }).toString();
    expect(isAllowedAuthStart(url.href, API)).toBe(true);
  });

  it.each([
    "http://api.example.com/api/v1/auth/google/start?client=app&code_challenge=" + challenge,
    "https://api.example.com/other?client=app&code_challenge=" + challenge,
    "https://api.example.com/api/v1/auth/google/start?client=web&code_challenge=" + challenge,
    "https://user:pass@api.example.com/api/v1/auth/google/start?client=app&code_challenge=" + challenge,
    "https://api.example.com/api/v1/auth/google/start?client=app",
    "https://api.example.com/api/v1/auth/google/start?client=app&code_challenge=short",
    "https://api.example.com.evil.example/api/v1/auth/google/start?client=app&code_challenge=" + challenge,
  ])("거부한다: %s", (url) => {
    expect(isAllowedAuthStart(url, API)).toBe(false);
  });

  it("API 출처 설정이 없거나 HTTPS가 아니면 로그인 시작을 거부한다", () => {
    const url = `https://api.example.com/api/v1/auth/google/start?client=app&code_challenge=${challenge}`;
    expect(isAllowedAuthStart(url, undefined)).toBe(false);
    expect(isAllowedAuthStart(url, "http://api.example.com")).toBe(false);
  });

  it("고정된 앱 콜백 주소만 허용한다", () => {
    expect(isAllowedAuthCallback(`${AUTH_RETURN_URL}?code=one-time`)).toBe(true);
    expect(isAllowedAuthCallback("axservice://other/callback?code=one-time")).toBe(false);
    expect(isAllowedAuthCallback("https://example.com/auth/callback?code=one-time")).toBe(false);
  });
});
