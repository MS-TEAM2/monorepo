import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ChangedSelectionNotice } from "@/components/screens/diagnosis-report-view";
import { holdDiagnosis, reportPlace, type Selection } from "@/components/screens/startup-provider";
import { CATEGORIES, INITIAL_PIN, NEIGHBORHOODS } from "@/lib/mock/startup/data";

const gongdeok = NEIGHBORHOODS[0]!;
const yeonnam = NEIGHBORHOODS[1]!;
const cafe = CATEGORIES.find((c) => c.id === "cafe")!;
const korean = CATEGORIES.find((c) => c.id === "korean")!;

const DIAGNOSED: Selection = {
  neighborhood: gongdeok,
  category: cafe,
  categories: [cafe],
  radiusM: 500,
  pinCenter: INITIAL_PIN,
};
const HELD = holdDiagnosis("diag_1", DIAGNOSED);

describe("결과 화면 제목은 진단 때 위치·업종 (SCRUM-242)", () => {
  it("진단할 때 위치·업종을 함께 보관한다", () => {
    expect(HELD.place).toEqual({ neighborhood: gongdeok, category: cafe });
  });

  it("조건이 같으면 진단 때 값 그대로, 안내 없음", () => {
    expect(reportPlace(HELD, DIAGNOSED)).toEqual({ neighborhood: gongdeok, category: cafe, changed: false });
  });

  it.each([
    ["업종", { category: korean }],
    ["위치", { neighborhood: yeonnam }],
  ])("%s을 바꿔도 제목은 진단 때 값이고 바뀌었다고 알린다", (_, patch) => {
    expect(reportPlace(HELD, { ...DIAGNOSED, ...patch })).toEqual({
      neighborhood: gongdeok,
      category: cafe,
      changed: true,
    });
  });

  it("바꾼 값을 되돌리면 안내가 사라진다", () => {
    const changed = { ...DIAGNOSED, category: korean };
    expect(reportPlace(HELD, changed).changed).toBe(true);
    expect(reportPlace(HELD, { ...changed, category: cafe }).changed).toBe(false);
  });

  it("반경·지도 업종 필터는 진단에 쓰지 않아 바꿨다고 보지 않는다", () => {
    expect(reportPlace(HELD, { ...DIAGNOSED, radiusM: 1000, categories: [] }).changed).toBe(false);
  });

  it("진단 없이 계산만 해 둔 결과면 지금 선택값을 쓴다", () => {
    const current = { ...DIAGNOSED, category: korean };
    expect(reportPlace(null, current)).toEqual({ neighborhood: gongdeok, category: korean, changed: false });
  });

  it("안내에는 지금 고른 조건과 다시 진단하기 버튼이 있다", () => {
    const html = renderToStaticMarkup(
      createElement(ChangedSelectionNotice, { neighborhood: gongdeok, category: korean, onRediagnose: () => {} }),
    );
    expect(html).toContain(`${gongdeok.name} · ${korean.label}`);
    expect(html).toContain("다른 진단 결과예요");
    expect(html).toContain("이 조건으로 다시 진단");
  });
});
