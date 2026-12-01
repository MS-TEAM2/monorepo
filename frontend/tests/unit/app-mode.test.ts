import { APP_INFO_GLOBAL } from "@ax/bridge";
import { describe, expect, it } from "vitest";

import {
  APP_MODE_ATTRIBUTE,
  APP_PLATFORM_ATTRIBUTE,
  APP_PREVIEW_KEY,
  appModeScript,
  appPlatformValue,
  MOBILE_APP_UI_QUERY,
} from "@/lib/app-mode";

/** 스크립트를 가짜 window·document 로 실행하고 붙은 속성과 탭 저장소를 돌려준다 */
function run(
  script: string,
  {
    appInfo,
    search = "",
    stored = {},
    narrow = false,
  }: { appInfo?: unknown; search?: string; stored?: Record<string, string>; narrow?: boolean },
) {
  const attributes: Record<string, string> = {};
  const storage = { ...stored };
  const window: Record<string, unknown> = {
    ...(appInfo !== undefined && { [APP_INFO_GLOBAL]: appInfo }),
    matchMedia: (query: string) => ({ matches: narrow && query === MOBILE_APP_UI_QUERY }),
  };
  const document = {
    documentElement: {
      setAttribute(name: string, value: string) {
        attributes[name] = value;
      },
    },
  };
  const sessionStorage = {
    getItem: (key: string) => storage[key] ?? null,
    setItem: (key: string, value: string) => {
      storage[key] = value;
    },
    removeItem: (key: string) => {
      delete storage[key];
    },
  };
  new Function("window", "document", "location", "sessionStorage", "URLSearchParams", script)(
    window,
    document,
    { search },
    sessionStorage,
    URLSearchParams,
  );
  return { attributes, storage };
}

const APP_INFO = { platform: "ios", bridgeVersion: 1 };

describe("appModeScript", () => {
  it("앱이 넣어 둔 앱 정보가 있으면 <html data-app> 과 기기 종류를 붙인다", () => {
    expect(run(appModeScript(), { appInfo: APP_INFO }).attributes).toEqual({
      [APP_MODE_ATTRIBUTE]: "",
      [APP_PLATFORM_ATTRIBUTE]: "ios",
    });
    expect(run(appModeScript(), { appInfo: { platform: "android", bridgeVersion: 1 } }).attributes).toEqual({
      [APP_MODE_ATTRIBUTE]: "",
      [APP_PLATFORM_ATTRIBUTE]: "android",
    });
  });

  it("모르는 기기 종류는 붙이지 않는다", () => {
    expect(run(appModeScript(), { appInfo: { platform: "web" } }).attributes).toEqual({ [APP_MODE_ATTRIBUTE]: "" });
    expect(appPlatformValue({ platform: "android" })).toBe("android");
    expect(appPlatformValue(null)).toBe("");
  });

  it("휴대폰 폭 브라우저도 앱 모양(data-app)으로 그리되 기기 종류는 붙이지 않는다", () => {
    expect(run(appModeScript(), { narrow: true }).attributes).toEqual({ [APP_MODE_ATTRIBUTE]: "" });
  });

  it("넓은 브라우저에서는 아무것도 붙이지 않는다", () => {
    expect(run(appModeScript(), {}).attributes).toEqual({});
  });

  it("배포 빌드에서는 ?app 을 붙여도 앱 화면으로 바꾸지 않는다", () => {
    expect(run(appModeScript(), { search: "?app" }).attributes).toEqual({});
  });

  it("개발 미리보기는 ?app 으로 켜고 같은 탭에서 유지하며 ?app=0 으로 끈다", () => {
    const script = appModeScript({ preview: true });

    const on = run(script, { search: "?app" });
    expect(on.attributes).toEqual({ [APP_MODE_ATTRIBUTE]: "" });
    expect(on.storage).toEqual({ [APP_PREVIEW_KEY]: "1" });

    expect(run(script, { stored: on.storage }).attributes).toEqual({ [APP_MODE_ATTRIBUTE]: "" });

    const off = run(script, { search: "?app=0", stored: on.storage });
    expect(off.attributes).toEqual({});
    expect(off.storage).toEqual({});
  });
});
