import { describe, expect, it } from "vitest";

import type { ChecklistGroup } from "@/lib/checklist/filter";
import {
  PHASE_NUDGE_KEY,
  markNudgeSeen,
  nextOpenGroup,
  nudgeTitle,
  phaseCounts,
  phaseMilestone,
  remainingEntries,
  resumeTarget,
  shouldNudgeOnLeave,
  type NudgeStorage,
} from "@/lib/checklist/phase-nudge";
import type { ChecklistEntry, ChecklistPhase } from "@/lib/checklist/types";

function entry(id: string, phase: ChecklistPhase): ChecklistEntry {
  return {
    id,
    phase,
    title: `항목 ${id}`,
    description: "설명",
    tag: "법적 의무",
    reportTypes: ["일반음식점"],
    condition: { text: "모든 영업자" },
    source: { name: "출처", url: "https://www.law.go.kr" },
    checkedAt: "2026-11-27",
    verified: true,
  };
}

function group(phase: ChecklistPhase, ids: string[]): ChecklistGroup {
  return { phase, items: ids.map((id) => ({ entry: entry(id, phase), matchedConditions: [] })) };
}

const groups = [group("계약 전", ["a", "b", "c"]), group("영업신고 전", ["d"]), group("개업 전후", ["e", "f"])];
const doneOf = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, true]));

function memoryStorage(initial: Record<string, string> = {}): NudgeStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

describe("phaseCounts", () => {
  it("시기마다 체크한 수와 전체 수를 센다", () => {
    expect(phaseCounts(groups, doneOf("a", "e"))).toEqual([
      { phase: "계약 전", done: 1, total: 3 },
      { phase: "영업신고 전", done: 0, total: 1 },
      { phase: "개업 전후", done: 1, total: 2 },
    ]);
  });
});

describe("phaseMilestone", () => {
  const step = (before: string[], after: string[]) =>
    phaseMilestone(phaseCounts(groups, doneOf(...before)), phaseCounts(groups, doneOf(...after)));

  it("체크로 하나만 남으면 one-left", () => {
    expect(step(["a"], ["a", "b"])).toEqual({ kind: "one-left", phase: "계약 전" });
  });

  it("체크로 시기를 다 채우면 complete", () => {
    expect(step(["a", "b"], ["a", "b", "c"])).toEqual({ kind: "complete", phase: "계약 전" });
  });

  it("아직 둘 이상 남았으면 없다", () => {
    expect(step([], ["a"])).toBeNull();
  });

  it("항목이 하나인 시기는 처음부터 하나 남은 상태라 one-left 없이 다 채울 때만 알린다", () => {
    expect(step([], ["d"])).toEqual({ kind: "complete", phase: "영업신고 전" });
  });

  it("항목이 둘인 시기에서 첫 체크는 one-left", () => {
    expect(step([], ["e"])).toEqual({ kind: "one-left", phase: "개업 전후" });
  });

  it("체크를 풀었으면 없다", () => {
    expect(step(["a", "b", "c"], ["a", "b"])).toBeNull();
  });
});

describe("remainingEntries", () => {
  it("체크하지 않은 항목을 화면 순서대로 준다", () => {
    expect(remainingEntries(groups[0], doneOf("b")).map((e) => e.id)).toEqual(["a", "c"]);
  });

  it("시기가 없으면 빈 목록", () => {
    expect(remainingEntries(undefined, {})).toEqual([]);
  });
});

describe("resumeTarget", () => {
  it("남은 항목이 있는 가장 앞 시기의 첫 빈 칸을 고른다", () => {
    expect(resumeTarget(groups, doneOf("a"))).toEqual({ groupIndex: 0, entryId: "b" });
  });

  it("순서대로 체크하지 않았어도 가장 앞의 빈 칸으로 간다(뒤 시기를 먼저 해도 앞 시기의 빈 칸)", () => {
    expect(resumeTarget(groups, doneOf("a", "c", "d", "e"))).toEqual({ groupIndex: 0, entryId: "b" });
  });

  it("앞 시기를 다 채웠으면 다음 시기의 첫 빈 칸으로 간다", () => {
    expect(resumeTarget(groups, doneOf("a", "b", "c", "f"))).toEqual({ groupIndex: 1, entryId: "d" });
  });

  it("모두 끝냈으면 null", () => {
    expect(resumeTarget(groups, doneOf("a", "b", "c", "d", "e", "f"))).toBeNull();
  });
});

describe("nextOpenGroup", () => {
  it("뒤쪽 시기에 남은 항목이 있으면 그 시기를 고른다", () => {
    expect(nextOpenGroup(groups, doneOf("a", "b", "c"), 0)).toEqual({ index: 1, phase: "영업신고 전", remaining: 1 });
  });

  it("뒤쪽이 다 끝났으면 앞쪽에서 남은 시기를 고른다", () => {
    expect(nextOpenGroup(groups, doneOf("a", "d", "e", "f"), 1)).toEqual({ index: 0, phase: "계약 전", remaining: 2 });
  });

  it("마지막 시기에서도 앞쪽에 남은 시기를 고른다", () => {
    expect(nextOpenGroup(groups, doneOf("a", "b", "c", "e", "f"), 2)).toEqual({
      index: 1,
      phase: "영업신고 전",
      remaining: 1,
    });
  });

  it("지금 시기는 고르지 않는다", () => {
    expect(nextOpenGroup(groups, doneOf("a", "b", "c", "d"), 2)).toBeNull();
  });

  it("모두 끝났으면 null", () => {
    expect(nextOpenGroup(groups, doneOf("a", "b", "c", "d", "e", "f"), 0)).toBeNull();
  });
});

describe("시기 안내 한 번만 띄우기", () => {
  it("남은 항목이 있고 처음이면 띄운다", () => {
    expect(shouldNudgeOnLeave(memoryStorage(), "korean", "계약 전", 2)).toBe(true);
  });

  it("남은 항목이 없으면 띄우지 않는다", () => {
    expect(shouldNudgeOnLeave(memoryStorage(), "korean", "계약 전", 0)).toBe(false);
  });

  it("한 번 띄운 업종·시기는 다시 띄우지 않고, 다른 시기·업종은 띄운다", () => {
    const storage = memoryStorage();
    markNudgeSeen(storage, "korean", "계약 전");
    expect(shouldNudgeOnLeave(storage, "korean", "계약 전", 2)).toBe(false);
    expect(shouldNudgeOnLeave(storage, "korean", "영업신고 전", 1)).toBe(true);
    expect(shouldNudgeOnLeave(storage, "cafe", "계약 전", 2)).toBe(true);
  });

  it("같은 시기를 두 번 남겨도 한 번만 기록한다", () => {
    const storage = memoryStorage();
    markNudgeSeen(storage, "korean", "계약 전");
    markNudgeSeen(storage, "korean", "계약 전");
    expect(JSON.parse(storage.data[PHASE_NUDGE_KEY] ?? "[]")).toEqual(["korean:계약 전"]);
  });

  it("저장 값이 깨졌거나 저장소가 없으면 처음처럼 띄운다", () => {
    expect(shouldNudgeOnLeave(memoryStorage({ [PHASE_NUDGE_KEY]: "{" }), "korean", "계약 전", 1)).toBe(true);
    expect(shouldNudgeOnLeave(null, "korean", "계약 전", 1)).toBe(true);
  });

  it("저장소가 쓰기를 막아도 오류를 내지 않는다", () => {
    const storage: NudgeStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => markNudgeSeen(storage, "korean", "계약 전")).not.toThrow();
  });
});

describe("nudgeTitle", () => {
  it("절반 넘게 채웠으면 거의 다 왔다고, 아니면 마치고 갈지 묻는다", () => {
    expect(nudgeTitle("계약 전", 1, 3)).toBe("계약 전 단계, 거의 다 왔어요");
    expect(nudgeTitle("계약 전", 2, 3)).toBe("계약 전 단계를 마치고 갈까요?");
  });
});
