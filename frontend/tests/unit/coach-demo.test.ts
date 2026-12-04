import { describe, expect, it } from "vitest";

import {
  blockDuringDemo,
  clearDemo,
  COACH_DEMO_KEY,
  DEMO_ATTRIBUTE,
  DEMO_HOME,
  DEMO_PLACE_TOKEN,
  DEMO_PREVIEW_PATH,
  demoSteps,
  flowForPage,
  isDemoRunning,
  parseDemo,
  readDemo,
  reloadsAfter,
  resolveDemoRoute,
  usesChecklist,
  usesExampleForm,
  usesExampleSelection,
  writeDemo,
  type DemoFlowId,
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

const FLOWS: DemoFlowId[] = ["explore", "explore-short", "diagnose", "contract", "guide"];

describe("화면별 데모 고르기", () => {
  it("화면마다 데모가 하나이고, 지도는 로그인 여부로 나뉜다", () => {
    expect(flowForPage("explore", true)).toBe("explore");
    expect(flowForPage("explore", false)).toBe("explore-short");
    expect(flowForPage("diagnose", true)).toBe("diagnose");
    expect(flowForPage("contract", true)).toBe("contract");
    expect(flowForPage("guide", true)).toBe("guide");
  });

  it("데모마다 준비해야 하는 것과 끝낸 뒤 처리가 정해져 있다", () => {
    expect(usesExampleSelection("explore")).toBe(true);
    expect(usesExampleSelection("diagnose")).toBe(true);
    expect(usesExampleSelection("contract")).toBe(false);
    expect(usesExampleForm("diagnose")).toBe(true);
    expect(usesExampleForm("explore")).toBe(false);
    expect(usesChecklist("guide")).toBe(true);
    expect(usesChecklist("contract")).toBe(false);
    // 동의 체크·고른 단계가 화면 안에 남는 데모는 끝나면 화면을 새로 불러온다
    // 계약서는 마칠 때 새로 불러오지 않는다. 화면이 두 번 뜨고 로그인 버튼이 잠깐 보이기 때문이다 (SCRUM-372)
    expect(reloadsAfter("contract", "finish")).toBe(false);
    expect(reloadsAfter("contract", "skip")).toBe(true);
    expect(reloadsAfter("guide", "finish")).toBe(true);
    expect(reloadsAfter("explore", "finish")).toBe(false);
    expect(reloadsAfter("diagnose", "skip")).toBe(false);
  });
});

describe("데모 단계", () => {
  it("모든 데모는 시작한 화면에서 시작하고 마지막은 가운데 카드로 마친다", () => {
    for (const flow of FLOWS) {
      for (const variant of ["web", "app"] as const) {
        const steps = demoSteps(flow, variant);
        expect(steps.length).toBeGreaterThanOrEqual(4);
        expect(steps[0]?.path).toBe(DEMO_HOME[flow]);
        expect(steps.at(-1)?.target).toBeNull();
        expect(steps.at(-1)?.cta).toBeTruthy();
        expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
      }
    }
  });

  it("지도 전체 흐름은 지도 → 진단 입력 → 결과 미리보기 순서로 화면이 이어진다", () => {
    const paths = demoSteps("explore", "app").map((s) => s.path);
    const seen: string[] = [];
    for (const path of paths) if (seen.at(-1) !== path) seen.push(path);
    expect(seen).toEqual(["/explore", "/diagnose", DEMO_PREVIEW_PATH]);
  });

  it("진단 데모는 입력 단계를 거쳐 결과 미리보기까지 가고 입력 칸을 짚는다", () => {
    const steps = demoSteps("diagnose", "web");
    const paths = steps.map((s) => s.path);
    expect(paths.at(-1)).toBe(DEMO_PREVIEW_PATH);
    expect(steps.some((s) => s.target?.startsWith("field:"))).toBe(true);
    expect(steps.some((s) => s.target === "diagnose-run" && s.advance !== "click")).toBe(true);
  });

  it("다른 화면으로 넘어가는 단계는 직접 눌러야 한다", () => {
    for (const flow of FLOWS) {
      const steps = demoSteps(flow, "app");
      steps.forEach((step, i) => {
        const next = steps[i + 1];
        if (next && next.path !== step.path) expect(step.advance).toBe("click");
      });
    }
  });

  it("계약서 흐름은 올리기 전에 결과 미리보기 자리를 알려 주되 누르게 하지는 않는다 (SCRUM-372)", () => {
    const steps = demoSteps("contract", "app");
    const preview = steps.find((step) => step.target === "contract-preview");
    expect(preview?.advance).toBeUndefined();
    const ids = steps.map((step) => step.id);
    expect(ids.indexOf("preview")).toBeLessThan(ids.indexOf("consent"));
  });

  it("실제 올리기·진단하기·저장 같은 API 동작은 누르게 하지 않는다", () => {
    const forbidden = new Set(["contract-submit", "diagnose-run"]);
    for (const flow of FLOWS) {
      for (const step of demoSteps(flow, "web")) {
        if (step.target && forbidden.has(step.target)) expect(step.advance).not.toBe("click");
      }
    }
  });

  it("계약서 데모는 예시 계약서로 넘어가는 동작을 한 번 가진다", () => {
    const actions = demoSteps("contract", "web").filter((s) => s.action);
    expect(actions.map((s) => s.action)).toEqual(["contract-example"]);
  });

  it("로그인하지 않으면 진단 없이 지도 안에서 마친다", () => {
    const steps = demoSteps("explore-short", "web");
    expect(steps.every((s) => s.path === "/explore")).toBe(true);
  });

  it("예시 상권 이름 자리 표시가 지도·진단 데모 본문에 있다", () => {
    expect(demoSteps("explore", "web")[0]?.body).toContain(DEMO_PLACE_TOKEN);
    expect(demoSteps("diagnose", "web").some((s) => s.body.includes(DEMO_PLACE_TOKEN))).toBe(true);
  });
});

describe("진행 상태 저장", () => {
  it("쓰고 읽고 지운다", () => {
    const session = memory();
    writeDemo(session, { flow: "diagnose", index: 3, snapshot: '{"a":1}', checklist: null });
    expect(readDemo(session)).toEqual({ flow: "diagnose", index: 3, snapshot: '{"a":1}', checklist: null });
    clearDemo(session);
    expect(readDemo(session)).toBeNull();
  });

  it("체크리스트 기록도 함께 저장한다", () => {
    const session = memory();
    writeDemo(session, { flow: "guide", index: 0, snapshot: null, checklist: '{"category":"korean"}' });
    expect(readDemo(session)?.checklist).toBe('{"category":"korean"}');
  });

  it("깨진 값·모양이 다른 값은 없는 것으로 본다", () => {
    const bad = [
      "{깨짐",
      "[]",
      "null",
      '{"flow":"x","index":0,"snapshot":null,"checklist":null}',
      '{"flow":"guide","index":-1,"snapshot":null,"checklist":null}',
      '{"flow":"guide","index":1.5,"snapshot":null,"checklist":null}',
      '{"flow":"guide","index":1,"snapshot":3,"checklist":null}',
      '{"flow":"guide","index":1,"snapshot":null,"checklist":3}',
      '{"flow":"guide","index":1,"snapshot":null}',
    ];
    for (const raw of bad) expect(readDemo(memory({ [COACH_DEMO_KEY]: raw }))).toBeNull();
    expect(readDemo(null)).toBeNull();
    expect(parseDemo(undefined)).toBeNull();
  });
});

describe("화면이 바뀔 때 이어갈지", () => {
  const steps = demoSteps("explore", "app");
  const goDiagnose = steps.findIndex((s) => s.id === "go-diagnose");

  it("단계의 화면이면 이어간다", () => {
    expect(resolveDemoRoute(steps, 0, "/explore")).toBe("resume");
    expect(resolveDemoRoute(steps, 0, "/explore/")).toBe("resume");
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

describe("둘러보기 중 링크 막기 (SCRUM-356)", () => {
  const root = (running: boolean) => ({ hasAttribute: (name: string) => running && name === DEMO_ATTRIBUTE });
  const event = () => {
    let prevented = false;
    return {
      preventDefault: () => {
        prevented = true;
      },
      get prevented() {
        return prevented;
      },
    };
  };

  it("둘러보기 중이면 기본 동작(링크 이동)을 막는다", () => {
    const e = event();
    expect(blockDuringDemo(e, root(true))).toBe(true);
    expect(e.prevented).toBe(true);
  });

  it("둘러보기가 아니면 링크가 그대로 동작한다", () => {
    const e = event();
    expect(blockDuringDemo(e, root(false))).toBe(false);
    expect(e.prevented).toBe(false);
  });

  it("문서가 없으면(정적 렌더링) 진행 중이 아니다", () => {
    expect(isDemoRunning(null)).toBe(false);
  });
});
