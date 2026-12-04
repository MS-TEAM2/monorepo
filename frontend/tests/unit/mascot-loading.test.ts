import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Mascot, MascotLoader, MascotSpinner } from "@/components/mascot";

const css = readFileSync(join(__dirname, "../../src/app/globals.css"), "utf8");

/** 동작 줄이기가 꺼져 있을 때만 적용되는 블록들 */
const motionSafeCss = css
  .split("@media (prefers-reduced-motion: no-preference)")
  .slice(1)
  .map((part) => part.slice(0, part.indexOf("\n}\n")))
  .join("\n");

describe("Mascot 움직임 (SCRUM-345)", () => {
  it("animated 이면 고른 움직임 이름을 남기고, 기본은 깡충 뛰기다", () => {
    expect(renderToStaticMarkup(createElement(Mascot, { animated: true }))).toContain('data-mascot-animated="hop"');
    expect(renderToStaticMarkup(createElement(Mascot, { animated: true, motion: "wave" }))).toContain(
      'data-mascot-animated="wave"',
    );
  });

  it("움직이지 않으면 움직임 이름을 남기지 않는다", () => {
    expect(renderToStaticMarkup(createElement(Mascot, { motion: "walk" }))).not.toContain("data-mascot-animated");
  });

  it("걷는 동안에는 그림자 대신 바닥 점선을 그린다", () => {
    const walking = renderToStaticMarkup(createElement(Mascot, { animated: true, motion: "walk" }));
    expect(walking).toContain("data-mascot-ground");
    expect(walking).not.toContain("data-mascot-shadow");
    const still = renderToStaticMarkup(createElement(Mascot, { motion: "walk" }));
    expect(still).toContain("data-mascot-shadow");
  });

  it("움직임은 모두 동작 줄이기가 꺼져 있을 때만 붙는다", () => {
    for (const motion of ["hop", "wave", "walk"]) {
      expect(motionSafeCss).toContain(`[data-mascot-animated="${motion}"]`);
    }
    for (const motion of ["hop", "lights", "tilt"]) {
      expect(motionSafeCss).toContain(`[data-mini-mascot="${motion}"]`);
    }
  });
});

describe("MascotLoader", () => {
  const html = renderToStaticMarkup(createElement(MascotLoader, { message: "로그인하는 중이에요…" }));

  it("상태 영역으로 문구를 바로 읽히게 하고, 마스코트는 장식으로 숨긴다", () => {
    expect(html).toContain('role="status"');
    expect(html).toContain("로그인하는 중이에요…");
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  it("빠른 응답에서 깜빡이지 않게 0.3초 뒤에 나타난다", () => {
    expect(html).toContain("data-loader-delay");
    expect(css).toMatch(/\[data-loader-delay\]\s*\{\s*animation: loader-appear 200ms ease-out 300ms both;/);
  });

  it("instant 이면 기다리지 않고 바로 나타난다 (SCRUM-374)", () => {
    const instant = renderToStaticMarkup(createElement(MascotLoader, { message: "불러오는 중", instant: true }));
    expect(instant).not.toContain("data-loader-delay");
    expect(instant).toContain("불러오는 중");
  });

  it("크기와 움직임을 고를 수 있다", () => {
    const md = renderToStaticMarkup(
      createElement(MascotLoader, { message: "불러오는 중", size: "md", motion: "wave" }),
    );
    expect(md).toContain("size-20");
    expect(md).toContain('data-mascot-animated="wave"');
    expect(html).toContain("size-28");
    expect(html.match(/data-loading-dot/g)).toHaveLength(3);
  });
});

describe("MascotSpinner", () => {
  it("장식이라 낭독기에서 숨기고 움직임 이름을 남긴다", () => {
    const html = renderToStaticMarkup(createElement(MascotSpinner, { motion: "tilt" }));
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('data-mini-mascot="tilt"');
    expect(html).toContain("size-4");
  });

  it("차양 켜기만 칸마다 시차를 두고 같은 색으로 칠한다", () => {
    const lights = renderToStaticMarkup(createElement(MascotSpinner, { motion: "lights" }));
    expect(lights.match(/animation-delay/g)).toHaveLength(4);
    expect(lights).not.toContain("fill-brand-200");
    const hop = renderToStaticMarkup(createElement(MascotSpinner));
    expect(hop).not.toContain("animation-delay");
    expect(hop).toContain("fill-brand-200");
  });
});
