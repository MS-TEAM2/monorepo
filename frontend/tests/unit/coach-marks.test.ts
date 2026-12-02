import { describe, expect, it } from "vitest";

import {
  COACH_GUIDES,
  COACH_HIDDEN_KEY,
  COACH_SNOOZE_KEY,
  coachPageFor,
  hideCoach,
  padRect,
  placeCard,
  resetCoach,
  shouldOfferCoach,
  snoozeCoach,
  unhideCoach,
  type CoachPage,
  type CoachStorage,
} from "@/lib/coach-marks";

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

describe("coachPageFor", () => {
  it("안내가 있는 네 화면과 첫 화면(상권 지도)만 찾는다", () => {
    expect(coachPageFor("/")).toBe("explore");
    expect(coachPageFor("/explore")).toBe("explore");
    expect(coachPageFor("/explore/")).toBe("explore");
    expect(coachPageFor("/diagnose.html")).toBe("diagnose");
    expect(coachPageFor("/contract")).toBe("contract");
    expect(coachPageFor("/guide")).toBe("guide");
  });

  it("하위 화면과 다른 화면은 안내가 없다", () => {
    expect(coachPageFor("/contract/result")).toBeNull();
    expect(coachPageFor("/diagnose/preview")).toBeNull();
    expect(coachPageFor("/policy")).toBeNull();
    expect(coachPageFor(null)).toBeNull();
  });
});

describe("다시 묻는 규칙", () => {
  const pages = Object.keys(COACH_GUIDES) as CoachPage[];

  it("처음 방문하면 묻는다", () => {
    for (const page of pages) expect(shouldOfferCoach(page, { local: memory(), session: memory() })).toBe(true);
  });

  it("다시 보지 않기를 하면 다음 방문에도 묻지 않는다", () => {
    const local = memory();
    hideCoach("guide", local);
    expect(shouldOfferCoach("guide", { local, session: memory() })).toBe(false);
    expect(shouldOfferCoach("explore", { local, session: memory() })).toBe(true);
  });

  it("체크 없이 닫으면 이번 방문에서만 숨기고 새 방문(새 세션)에는 또 묻는다", () => {
    const local = memory();
    const session = memory();
    snoozeCoach("diagnose", session);
    expect(shouldOfferCoach("diagnose", { local, session })).toBe(false);
    expect(shouldOfferCoach("diagnose", { local, session: memory() })).toBe(true);
    expect(local.data[COACH_HIDDEN_KEY]).toBeUndefined();
  });

  it("다시 보지 않기를 풀면 다시 묻는다", () => {
    const local = memory();
    hideCoach("contract", local);
    hideCoach("guide", local);
    unhideCoach("contract", local);
    expect(shouldOfferCoach("contract", { local, session: memory() })).toBe(true);
    expect(shouldOfferCoach("guide", { local, session: memory() })).toBe(false);
  });

  it("숨겨 둔 적 없는 화면을 풀어도 저장소를 건드리지 않는다", () => {
    const local = memory();
    unhideCoach("explore", local);
    expect(local.data[COACH_HIDDEN_KEY]).toBeUndefined();
  });

  it("초기화하면 모든 화면을 다시 묻는다", () => {
    const local = memory();
    const session = memory();
    for (const page of ["explore", "diagnose", "contract", "guide"] as const) {
      hideCoach(page, local);
      snoozeCoach(page, session);
    }
    resetCoach(local, session);
    for (const page of ["explore", "diagnose", "contract", "guide"] as const) {
      expect(shouldOfferCoach(page, { local, session })).toBe(true);
    }
    expect(() => resetCoach(null, undefined)).not.toThrow();
  });

  it("같은 화면을 두 번 저장해도 한 번만 남긴다", () => {
    const session = memory();
    snoozeCoach("explore", session);
    snoozeCoach("explore", session);
    expect(JSON.parse(session.data[COACH_SNOOZE_KEY] ?? "[]")).toEqual(["explore"]);
  });

  it("깨진 저장값·저장소 없음·저장 실패에도 멈추지 않는다", () => {
    expect(shouldOfferCoach("explore", { local: memory({ [COACH_HIDDEN_KEY]: "{깨짐" }), session: null })).toBe(true);
    expect(
      shouldOfferCoach("explore", { local: memory({ [COACH_HIDDEN_KEY]: '["없는화면", 3]' }), session: undefined }),
    ).toBe(true);
    const broken: CoachStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {},
    };
    expect(() => hideCoach("explore", broken)).not.toThrow();
    expect(() => hideCoach("explore", null)).not.toThrow();
  });
});

describe("안내 단계", () => {
  it("모든 화면에 웹·앱 단계가 있고 단계 id 가 겹치지 않는다", () => {
    for (const guide of Object.values(COACH_GUIDES)) {
      for (const variant of ["web", "app"] as const) {
        const steps = guide.steps[variant];
        expect(steps.length).toBeGreaterThanOrEqual(3);
        expect(steps.length).toBeLessThanOrEqual(5);
        expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
        for (const step of steps) expect(step.title.length + step.body.length).toBeGreaterThan(0);
      }
    }
  });

  it("앱은 하단 탭, 웹은 위쪽 메뉴를 짚는다", () => {
    for (const page of ["explore", "diagnose", "guide"] as const) {
      expect(COACH_GUIDES[page].steps.app.some((s) => s.target === "tabs")).toBe(true);
      expect(COACH_GUIDES[page].steps.web.some((s) => s.target === "nav")).toBe(true);
    }
  });
});

describe("padRect", () => {
  it("둘레를 넓히되 화면 밖으로 나가지 않는다", () => {
    const viewport = { width: 390, height: 844 };
    expect(padRect({ top: 100, left: 20, width: 100, height: 40 }, 6, viewport)).toEqual({
      top: 94,
      left: 14,
      width: 112,
      height: 52,
    });
    expect(padRect({ top: 2, left: 2, width: 400, height: 900 }, 8, viewport)).toEqual({
      top: 0,
      left: 0,
      width: 390,
      height: 844,
    });
  });
});

describe("placeCard", () => {
  const viewport = { width: 390, height: 844 };
  const card = { width: 300, height: 180 };

  it("아래에 자리가 있으면 요소 아래에 두고 가로는 요소 가운데에 맞춘다", () => {
    const placed = placeCard({
      target: { top: 120, left: 145, width: 100, height: 40 },
      viewport,
      card,
      placement: "bottom",
    });
    expect(placed.side).toBe("bottom");
    expect(placed.top).toBe(120 + 40 + 14);
    expect(placed.left).toBe(195 - 150);
    expect(placed.arrowLeft).toBe(150);
  });

  it("원하는 쪽에 자리가 없으면 반대쪽에 둔다", () => {
    const low = { top: 700, left: 20, width: 100, height: 60 };
    expect(placeCard({ target: low, viewport, card, placement: "bottom" }).side).toBe("top");
    const high = { top: 20, left: 20, width: 100, height: 60 };
    expect(placeCard({ target: high, viewport, card, placement: "top" }).side).toBe("bottom");
  });

  it("가장자리 요소는 말풍선이 화면 밖으로 나가지 않고 화살표는 요소를 가리킨다", () => {
    const placed = placeCard({
      target: { top: 300, left: 350, width: 36, height: 36 },
      viewport,
      card,
      placement: "bottom",
    });
    expect(placed.left).toBe(390 - 300 - 12);
    expect(placed.left + card.width).toBeLessThanOrEqual(viewport.width - 12);
    // 요소 가운데(368)가 말풍선 오른쪽 끝에 가까워 화살표는 모서리 둥근 부분 안(card.width - 22)에 둔다
    expect(placed.arrowLeft).toBe(278);
    const leftEdge = placeCard({ target: { top: 300, left: 0, width: 36, height: 36 }, viewport, card });
    expect(leftEdge.left).toBe(12);
    expect(leftEdge.arrowLeft).toBe(22);
  });

  it("요소가 화면 대부분을 덮어 위아래 자리가 없으면 화면 안쪽 아래에 올린다", () => {
    const placed = placeCard({ target: { top: 20, left: 0, width: 390, height: 800 }, viewport, card });
    expect(placed.side).toBe("inside");
    expect(placed.top).toBe(844 - 180 - 12);
  });

  it("auto 는 자리가 더 넓은 쪽을 고른다", () => {
    expect(placeCard({ target: { top: 600, left: 100, width: 100, height: 50 }, viewport, card }).side).toBe("top");
    expect(placeCard({ target: { top: 100, left: 100, width: 100, height: 50 }, viewport, card }).side).toBe("bottom");
  });
});
