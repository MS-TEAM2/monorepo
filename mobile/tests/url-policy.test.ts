import { describe, expect, test } from "vitest";

import { allowedExternalUrl, decideNavigation, devWebUrl } from "../src/lib/url-policy";

const WEB = "https://ax.example.com";

describe("decideNavigation", () => {
  test.each([
    ["같은 출처의 다른 경로", "https://ax.example.com/settings?tab=1"],
    ["웹뷰 내부 빈 프레임", "about:blank"],
    ["웹뷰 내부 srcdoc", "about:srcdoc"],
    ["계약서 PDF iframe 미리보기", "blob:https://ax.example.com/1234"],
  ])("%s은 웹뷰에서 연다", (_, url) => {
    expect(decideNavigation(url, WEB)).toEqual({ kind: "webview" });
  });

  test.each([
    ["다른 사이트", "https://google.com", "https://google.com/"],
    ["전화", "tel:01012345678", "tel:01012345678"],
    ["메일", "mailto:team@example.com", "mailto:team@example.com"],
    ["문자", "sms:01012345678", "sms:01012345678"],
  ])("%s은 OS에서 연다", (_, url, normalized) => {
    expect(decideNavigation(url, WEB)).toEqual({ kind: "external", url: normalized });
  });

  test.each([
    ["다른 출처의 HTTP", "http://ax.example.com"],
    ["다른 출처의 blob", "blob:https://evil.example/1234"],
    ["data 문서", "data:text/html,<script>alert(1)</script>"],
    ["javascript 이동", "javascript:alert(1)"],
    ["임의 앱 스킴", "axservice://auth/callback?code=x"],
    ["잘못된 주소", "::::"],
    ["제어 문자 포함", "https://google.com\n.evil.example"],
  ])("%s은 웹뷰와 OS 모두에서 차단한다", (_, url) => {
    expect(decideNavigation(url, WEB)).toEqual({ kind: "blocked" });
  });
});

describe("allowedExternalUrl", () => {
  test.each(["https://example.com", "tel:+821012345678", "mailto:team@example.com", "sms:+821012345678"])(
    "허용한 외부 주소: %s",
    (url) => expect(allowedExternalUrl(url)).not.toBeNull(),
  );

  test.each([
    "http://example.com",
    "file:///tmp/test",
    "javascript:alert(1)",
    "data:text/html,hello",
    "https://user:pass@example.com",
  ])("거부한 외부 주소: %s", (url) => expect(allowedExternalUrl(url)).toBeNull());
});

describe("devWebUrl", () => {
  test("Expo 개발 서버의 호스트로 웹 개발 서버 주소를 만든다", () => {
    expect(devWebUrl("192.168.0.10:8081", 3000)).toBe("http://192.168.0.10:3000");
  });

  test("호스트 정보가 없으면 null", () => {
    expect(devWebUrl(undefined, 3000)).toBeNull();
  });
});
