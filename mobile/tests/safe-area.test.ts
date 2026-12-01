import { describe, expect, test } from "vitest";

import { safeAreaScript } from "../src/lib/safe-area";

/** 스크립트를 가짜 <html> 위에서 실행하고 넣은 CSS 변수를 돌려준다 */
function run(script: string): Record<string, string> {
  const props: Record<string, string> = {};
  const document = { documentElement: { style: { setProperty: (k: string, v: string) => (props[k] = v) } } };
  new Function("document", script)(document);
  return props;
}

describe("safeAreaScript", () => {
  test("기기 안전 영역 높이를 --app-safe-* 변수로 넣는다", () => {
    expect(run(safeAreaScript({ top: 47, right: 0, bottom: 34, left: 0 }))).toEqual({
      "--app-safe-top": "47px",
      "--app-safe-right": "0px",
      "--app-safe-bottom": "34px",
      "--app-safe-left": "0px",
    });
  });

  test("소수점은 반올림하고 음수·NaN 은 0px 로 둔다", () => {
    expect(run(safeAreaScript({ top: 24.6, right: -1, bottom: Number.NaN, left: 0 }))).toMatchObject({
      "--app-safe-top": "25px",
      "--app-safe-right": "0px",
      "--app-safe-bottom": "0px",
    });
  });

  test("웹뷰 injectJavaScript 규칙대로 true 로 끝난다", () => {
    expect(safeAreaScript({ top: 0, right: 0, bottom: 0, left: 0 }).endsWith("true;")).toBe(true);
  });
});
