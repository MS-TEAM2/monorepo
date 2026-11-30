import { describe, expect, it } from "vitest";

import { PIN_PATH, pinCursor } from "@/lib/pin-cursor";

describe("지도에서 고를 때의 핀 커서 (SCRUM-219)", () => {
  it("반경 중심 핀과 같은 모양의 SVG 커서이고 핀 끝(15, 37)이 누르는 지점이다", () => {
    const cursor = pinCursor("#ea580c", "#ffffff");
    expect(cursor.startsWith('url("data:image/svg+xml,')).toBe(true);
    expect(cursor.endsWith('") 15 37, crosshair')).toBe(true);
    const svg = decodeURIComponent(cursor.slice('url("data:image/svg+xml,'.length, cursor.indexOf('")')));
    expect(svg).toContain(`d="${PIN_PATH}"`);
    expect(svg).toContain('fill="#ea580c"');
  });

  it("색 토큰을 읽지 못하면 십자 커서로 둔다", () => {
    expect(pinCursor("", "#ffffff")).toBe("crosshair");
  });
});
