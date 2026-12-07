import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { StepProgress } from "@/components/screens/step-progress";

describe("StepProgress", () => {
  it("스크롤할 때 아래 고정 버튼 줄(z-20)이 덮지 않도록 그 위(z-30)에 붙는다", () => {
    const html = renderToStaticMarkup(createElement(StepProgress, { labels: ["올리기", "확인", "결과"], step: 0 }));
    expect(html).toContain("sticky");
    expect(html).toContain("z-30");
    expect(html).not.toContain("z-20");
  });
});
