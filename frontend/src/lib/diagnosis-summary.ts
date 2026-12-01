import { formatManAmount } from "@/lib/mock/startup/calc";
import type { FormState } from "@/lib/mock/startup/types";

/**
 * 진단 입력값 요약 (SCRUM-247). 진단하기 직전 최종 확인과 결과 화면의 `입력값 보기`가 같은 줄을 쓴다.
 * 진단(A09)에 저장되는 값만 보여 준다. 중도 종료 조건은 결과 화면에서 가정으로 바꾸는 값이라 넣지 않는다.
 */
export type SummaryRow = { label: string; value: string };
export type SummaryGroup = { title: string; rows: SummaryRow[] };

export const NOT_ENTERED = "입력 안 함";

const blank = (value: string) => value.trim() === "" || Number.isNaN(Number(value));
const man = (value: string) => (blank(value) ? NOT_ENTERED : formatManAmount(Number(value)));

export function diagnosisInputSummary(input: {
  address: string;
  categoryName: string;
  form: FormState;
}): SummaryGroup[] {
  const { form } = input;
  const rent = blank(form.rentMan)
    ? NOT_ENTERED
    : `${man(form.rentMan)} (부가세 ${form.rentVatSeparate ? "별도" : "포함"})`;
  return [
    {
      title: "위치·업종",
      rows: [
        { label: "위치", value: input.address },
        { label: "업종", value: input.categoryName },
        {
          label: "매장 면적",
          value: blank(form.areaM2) || Number(form.areaM2) <= 0 ? NOT_ENTERED : `${Number(form.areaM2)}㎡`,
        },
      ],
    },
    {
      title: "월 비용",
      rows: [
        { label: "월세", value: rent },
        { label: "월 관리비", value: man(form.maintenanceMan) },
        { label: "월 인건비", value: man(form.laborMan) },
        { label: "기타 고정비", value: man(form.otherFixedMan) },
      ],
    },
    {
      title: "매출",
      rows: [
        { label: "예상 월매출", value: man(form.expectedSalesMan) },
        { label: "변동비율", value: blank(form.variableCostRate) ? NOT_ENTERED : `${Number(form.variableCostRate)}%` },
      ],
    },
    {
      title: "초기 비용",
      rows: [
        { label: "보증금", value: man(form.depositMan) },
        { label: "권리금", value: man(form.keyMoneyMan) },
        { label: "시설·인테리어비", value: man(form.facilityCostMan) },
      ],
    },
  ];
}
