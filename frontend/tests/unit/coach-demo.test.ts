import { describe, expect, it } from "vitest";

import {
  clearDemo,
  COACH_DEMO_KEY,
  demoPaths,
  demoSteps,
  DEMO_PLACE_TOKEN,
  DEMO_PREVIEW_PATH,
  readDemo,
  resolveDemoRoute,
  writeDemo,
} from "@/lib/coach-demo";
import type { CoachStorage } from "@/lib/coach-marks";

function memory(initial: Record<string, string> = {}): CoachStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
    removeItem: (key) => {
      delete data[key];
    },
  };
}

describe("예시로 따라 해보기 단계", () => {
  it("전체 흐름은 지도 → 진단 입력 → 결과 미리보기 순서로 화면이 이어진다", () => {
    for (const variant of ["web", "app"] as const) {
      const steps = demoSteps("full", variant);
      const paths = steps.map((s) => s.path);
      expect(paths[0]).toBe("/explore");
      expect(paths.at(-1)).toBe(DEMO_PREVIEW_PATH);
      // 같은 화면의 단계가 흩어져 있지 않다(한 번 떠난 화면으로 돌아오지 않는다)
      const seen: string[] = [];
      for (const path of paths) if (seen.at(-1) !== path) seen.push(path);
      expect(seen).toEqual(["/explore", "/diagnose", DEMO_PREVIEW_PATH]);
      expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
    }
  });

  it("다른 화면으로 넘어가는 단계는 직접 눌러야 하고, 마지막은 가운데 카드다", () => {
    const steps = demoSteps("full", "app");
    steps.forEach((step, i) => {
      const next = steps[i + 1];
      if (next && next.path !== step.path) expect(step.advance).toBe("click");
    });
    expect(steps.at(-1)?.target).toBeNull();
    expect(steps.at(-1)?.cta).toBeTruthy();
  });

  it("로그인하지 않았으면 진단 없이 지도 안에서 마친다", () => {
    const steps = demoSteps("short", "web");
    expect(steps.every((s) => s.path === "/explore")).toBe(true);
    expect(steps.at(-1)?.target).toBeNull();
    expect([...demoPaths("short", "web")]).toEqual(["/explore"]);
  });

  it("예시 상권 이름 자리 표시가 첫 단계 본문에 있다", () => {
    expect(demoSteps("full", "web")[0]?.body).toContain(DEMO_PLACE_TOKEN);
  });
});

describe("진행 상태 저장", () => {
  it("쓰고 읽고 지운다", () => {
    const session = memory();
    writeDemo(session, { flow: "full", index: 3, snapshot: '{"a":1}' });
    expect(readDemo(session)).toEqual({ flow: "full", index: 3, snapshot: '{"a":1}' });
    clearDemo(session);
    expect(readDemo(session)).toBeNull();
  });

  it("선택값이 없던 사람은 snapshot 이 null 이다", () => {
    const session = memory();
    writeDemo(session, { flow: "short", index: 0, snapshot: null });
    expect(readDemo(session)?.snapshot).toBeNull();
  });

  it("깨진 값·모양이 다른 값은 없는 것으로 본다", () => {
    for (const raw of [
      "{깨짐",
      "[]",
      "null",
      '{"flow":"x","index":0,"snapshot":null}',
      '{"flow":"full","index":-1,"snapshot":null}',
      '{"flow":"full","index":1.5,"snapshot":null}',
      '{"flow":"full","index":1,"snapshot":3}',
    ]) {
      expect(readDemo(memory({ [COACH_DEMO_KEY]: raw }))).toBeNull();
    }
    expect(readDemo(null)).toBeNull();
  });
});

describe("화면이 바뀔 때 이어갈지", () => {
  const steps = demoSteps("full", "app");
  const goDiagnose = steps.findIndex((s) => s.id === "go-diagnose");

  it("단계의 화면이면 이어간다", () => {
    expect(resolveDemoRoute(steps, 0, "/explore")).toBe("resume");
  });

  it("누르면 넘어가는 단계에서 다음 화면으로 이동했으면 이어간다", () => {
    expect(resolveDemoRoute(steps, goDiagnose, "/diagnose")).toBe("resume");
  });

  it("데모가 지나지 않는 화면이나 건너뛴 화면이면 끝낸다", () => {
    expect(resolveDemoRoute(steps, 0, "/contract")).toBe("abandon");
    expect(resolveDemoRoute(steps, 0, "/diagnose")).toBe("abandon");
    expect(resolveDemoRoute(steps, steps.length - 1, "/explore")).toBe("abandon");
    expect(resolveDemoRoute(steps, 999, "/explore")).toBe("abandon");
  });
});
