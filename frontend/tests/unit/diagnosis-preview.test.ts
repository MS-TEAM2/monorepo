import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DiagnosisReportView } from "@/components/screens/diagnosis-report-view";
import { buildDiagnosisPreview } from "@/lib/diagnosis-preview";

function renderReport(preview: boolean): string {
  const data = buildDiagnosisPreview();
  return renderToStaticMarkup(
    createElement(DiagnosisReportView, {
      preview,
      neighborhood: data.neighborhood,
      category: data.category,
      radiusM: data.radiusM,
      report: data.report,
      areaProvided: true,
      formState: data.form,
      onChangeForm: () => {},
      sliderRentMan: Number(data.form.rentMan),
      initialRentMan: Number(data.form.rentMan),
      onSliderRentChange: () => {},
      isSliderSyncing: false,
      onViewInputs: () => {},
      canViewInputs: false,
      onGoContract: () => {},
      onGoGuide: () => {},
    }),
  );
}

describe("결과 미리보기 예시 데이터 (SCRUM-253)", () => {
  it("결과 화면에 필요한 생존·손익 값을 모두 갖춘다", () => {
    const { report } = buildDiagnosisPreview();

    expect(report.survival.status).toBe("available");
    if (report.survival.status === "available") {
      expect(report.survival.rows.map((row) => row.year)).toEqual([1, 2, 3]);
    }
    expect(report.profit.hasExpectedSales).toBe(true);
    expect(report.profit.bepSalesKrw).toBeGreaterThan(0);
    expect(report.loss.hasSales).toBe(true);
  });

  it("월세를 바꾸면 같은 계산식으로 손익을 다시 구한다", () => {
    const base = buildDiagnosisPreview();
    const higher = buildDiagnosisPreview(base.form, Number(base.form.rentMan) + 100);

    expect(higher.report.profit.bepSalesKrw).toBeGreaterThan(base.report.profit.bepSalesKrw);
    expect(higher.report.survival).toEqual(base.report.survival);
  });

  it("미리보기 결과 화면에서는 계약서·체크리스트 안내를 숨긴다", () => {
    expect(renderReport(true)).not.toContain("임대차 계약서 검토하기");
    expect(renderReport(false)).toContain("임대차 계약서 검토하기");
  });

  it("결과 화면에 서버 실패 안내 문구가 없다", () => {
    expect(renderReport(false)).not.toContain("이 기기에서 계산한 결과");
  });
});

describe("결과 화면 계약서 검토 버튼 줄 (SCRUM-253)", () => {
  it("휴대폰 폭에서는 위아래로 쌓고 버튼 글자를 꺾지 않는다", () => {
    const markup = renderReport(false);
    const row = markup.match(/<div class="([^"]*)"><button[^>]*>(?:(?!<\/button>).)*체크리스트/)?.[1] ?? "";

    expect(row).toContain("flex-col");
    expect(row).toContain("sm:flex-row");
    const contractButton =
      markup.match(/<button[^>]*class="([^"]*)"[^>]*>(?:(?!<\/button>).)*임대차 계약서 검토하기/)?.[1] ?? "";
    expect(contractButton).toContain("whitespace-nowrap");
  });
});
