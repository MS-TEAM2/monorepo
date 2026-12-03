import { describe, expect, it } from "vitest";

import {
  COACH_AFTER_DEMO_KEY,
  COACH_GUIDES,
  COACH_HIDDEN_KEY,
  COACH_LATER_KEY,
  coachPageFor,
  consumeDemoEnded,
  hideCoach,
  markDemoEnded,
  padRect,
  placeCard,
  postponeCoach,
  resetCoach,
  shouldOfferCoach,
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
    for (const page of pages) expect(shouldOfferCoach(page, memory())).toBe(true);
  });

  it("다시 보지 않기를 한 화면만 묻지 않는다", () => {
    const local = memory();
    hideCoach("guide", local);
    expect(shouldOfferCoach("guide", local)).toBe(false);
    expect(shouldOfferCoach("explore", local)).toBe(true);
  });

  it("체크하지 않으면 몇 번을 닫아도 계속 묻는다(저장하지 않는다)", () => {
    const local = memory();
    unhideCoach("diagnose", local);
    unhideCoach("diagnose", local);
    expect(shouldOfferCoach("diagnose", local)).toBe(true);
    expect(local.data[COACH_HIDDEN_KEY]).toBeUndefined();
  });

  it("다시 보지 않기를 풀면 다시 묻는다", () => {
    const local = memory();
    hideCoach("contract", local);
    hideCoach("guide", local);
    unhideCoach("contract", local);
    expect(shouldOfferCoach("contract", local)).toBe(true);
    expect(shouldOfferCoach("guide", local)).toBe(false);
  });

  it("초기화하면 모든 화면을 다시 묻는다", () => {
    const local = memory();
    for (const page of pages) hideCoach(page, local);
    resetCoach(local);
    for (const page of pages) expect(shouldOfferCoach(page, local)).toBe(true);
    expect(() => resetCoach(null)).not.toThrow();
  });

  it("나중에는 이번 방문(sessionStorage) 동안 그 화면만 묻지 않고, 새로 열면 다시 묻는다 (SCRUM-333)", () => {
    const local = memory();
    const session = memory();
    postponeCoach("diagnose", session);
    postponeCoach("diagnose", session);
    expect(shouldOfferCoach("diagnose", local, session)).toBe(false);
    expect(shouldOfferCoach("explore", local, session)).toBe(true);
    expect(JSON.parse(session.data[COACH_LATER_KEY] ?? "[]")).toEqual(["diagnose"]);
    expect(local.data[COACH_HIDDEN_KEY]).toBeUndefined();
    // 새 방문: 탭 저장소가 비면 다시 묻는다
    expect(shouldOfferCoach("diagnose", local, memory())).toBe(true);
    expect(() => postponeCoach("diagnose", null)).not.toThrow();
  });

  it("같은 화면을 두 번 숨겨도 한 번만 남긴다", () => {
    const local = memory();
    hideCoach("explore", local);
    hideCoach("explore", local);
    expect(JSON.parse(local.data[COACH_HIDDEN_KEY] ?? "[]")).toEqual(["explore"]);
  });

  it("깨진 저장값·저장소 없음·저장 실패에도 멈추지 않는다", () => {
    expect(shouldOfferCoach("explore", memory({ [COACH_HIDDEN_KEY]: "{깨짐" }))).toBe(true);
    expect(shouldOfferCoach("explore", memory({ [COACH_HIDDEN_KEY]: '["없는화면", 3]' }))).toBe(true);
    expect(shouldOfferCoach("explore", null)).toBe(true);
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

describe("둘러보기가 막 끝났다는 표시", () => {
  it("한 번만 쓰이고 지워진다", () => {
    const session = memory();
    markDemoEnded(session, 1_000);
    expect(consumeDemoEnded(session, 2_000)).toBe(true);
    expect(consumeDemoEnded(session, 2_000)).toBe(false);
    expect(session.data[COACH_AFTER_DEMO_KEY]).toBeUndefined();
  });

  it("오래된 표시는 무시한다", () => {
    const session = memory();
    markDemoEnded(session, 1_000);
    expect(consumeDemoEnded(session, 1_000 + 60_000)).toBe(false);
  });

  it("표시가 없거나 깨졌거나 저장소가 없어도 멈추지 않는다", () => {
    expect(consumeDemoEnded(memory())).toBe(false);
    expect(consumeDemoEnded(memory({ [COACH_AFTER_DEMO_KEY]: "abc" }))).toBe(false);
    expect(consumeDemoEnded(null)).toBe(false);
    expect(() => markDemoEnded(null)).not.toThrow();
  });
});

describe("안내 창 문구", () => {
  it("모든 화면에 제목과 세 줄 설명이 있다", () => {
    for (const guide of Object.values(COACH_GUIDES)) {
      expect(guide.title.length).toBeGreaterThan(0);
      expect(guide.lines).toHaveLength(3);
      for (const line of guide.lines) expect(line.length).toBeGreaterThan(0);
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
