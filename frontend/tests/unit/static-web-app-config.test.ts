import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

/** Azure Static Web Apps 설정 (public/ → 빌드 결과 out/ 에 그대로 복사된다) */
type Route = { route: string; headers?: Record<string, string> };
const config = JSON.parse(readFileSync(resolve(__dirname, "../../public/staticwebapp.config.json"), "utf8")) as {
  routes?: Route[];
  globalHeaders?: Record<string, string>;
};

const cacheControl = (route: Route) =>
  Object.entries(route.headers ?? {}).find(([name]) => name.toLowerCase() === "cache-control")?.[1];

describe("staticwebapp.config.json 캐시 (SCRUM-366)", () => {
  it("이름에 해시가 붙은 /_next/static/* 은 1년 동안 다시 묻지 않고 캐시한다", () => {
    const route = config.routes?.find((r) => r.route === "/_next/static/*");
    expect(route).toBeDefined();
    expect(cacheControl(route!)).toBe("public, max-age=31536000, immutable");
  });

  it("HTML·RSC 데이터처럼 해시가 없는 파일에는 긴 캐시를 주지 않는다 (배포가 바로 보여야 한다)", () => {
    const longCached = (config.routes ?? []).filter((r) => cacheControl(r)?.includes("immutable"));
    expect(longCached.map((r) => r.route)).toEqual(["/_next/static/*"]);
    const globalCache = Object.keys(config.globalHeaders ?? {}).some((name) => name.toLowerCase() === "cache-control");
    expect(globalCache).toBe(false);
  });
});
