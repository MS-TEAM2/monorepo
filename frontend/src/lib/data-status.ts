/**
 * S11 자료 기준 안내에 보여 주는 계산 방법과 개인정보 처리 문구 (Notion 기획서 S11·7·11장).
 */

/** 계산식 한 줄. expression 의 조각은 화면에서 조각 단위로만 줄을 바꾼다 */
export type FormulaItem = { label: string; expression: readonly string[] };
export type Formula = { title: string; items: readonly FormulaItem[]; notes: readonly string[] };

/** 손익·예상 손실·생존확률 계산 방법 (기획서 7장). 모델 이름은 보여 주지 않는다 (SCRUM-308) */
export const FORMULAS: readonly Formula[] = [
  {
    title: "손익",
    items: [
      { label: "월 고정비", expression: ["월세", "+ 관리비", "+ 인건비", "+ 기타 고정비"] },
      { label: "손익분기 매출", expression: ["월 고정비", "÷ (1 − 변동비율)"] },
      { label: "예상 월손익", expression: ["예상 월매출 × (1 − 변동비율)", "− 월 고정비"] },
      {
        label: "감당 가능한 월세",
        expression: ["예상 월매출 × (1 − 변동비율)", "− (관리비 + 인건비 + 기타 고정비)"],
      },
    ],
    notes: [],
  },
  {
    title: "중도 종료 시 예상 손실",
    items: [
      {
        label: "예상 손실",
        expression: [
          "권리금",
          "+ 시설비",
          "+ 종료 시점까지 누적 영업손실",
          "+ 종료 후 부담할 월세·관리비",
          "+ 위약금",
          "+ 원상복구비",
        ],
      },
    ],
    notes: ["보증금은 돌려받는다고 보고 뺐어요. 돌려받지 못하면 손실이 더 커질 수 있어요."],
  },
  {
    title: "생존확률",
    items: [],
    notes: [
      "개업 후 1·2·3년 동안 영업을 이어 갈 확률이에요.",
      "1·2·3년 모두 업종, 면적, 자치구, 이 자리의 최근 매장 이력을 반영한 결과예요.",
      "면적이나 위치 조건을 알 수 없으면 서울 같은 업종 통계를 써요.",
    ],
  },
];

/** 개인정보 처리 (기획서 11장, specs/social-login R6) */
export const PRIVACY_NOTES: readonly string[] = [
  "로그인은 구글·카카오 식별값만 저장해요. 이메일·이름·사진과 공급자 토큰은 저장하지 않아요.",
  "진단·계약 자료는 생성 후 30일 보관하고, 내 계정에서만 볼 수 있어요.",
  "계약서 원본과 글자 인식 보관분은 처리 후 삭제를 요청해요(장애 시 지연될 수 있어요).",
  "계약서 내용, 정확한 좌표, 주소·상호 검색어, 로그인 토큰은 로그에 남기지 않아요.",
  "매장의 전화번호와 대표자 정보는 저장하지 않아요.",
];
