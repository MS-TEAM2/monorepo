import type { components } from "@/lib/api/schema";

/**
 * 월세 슬라이더의 서버 계산(A13) 규칙 (스펙 specs/rent-profit plan, SCRUM-131).
 * 움직이는 동안은 브라우저(lib/profit.ts)가 바로 계산하고, 손을 놓았을 때만 A13을 한 번 부른다.
 */
export type SimulationCreateRequest = components["schemas"]["SimulationCreateRequest"];

/** A13 의 월세 최소값(1원). 0원은 서버가 받지 않으므로 부르지 않는다 */
const MIN_RENT_WON = 1;

/** 만원 → A13 요청. 월세만 덮어쓰고 나머지 비용·부가세 여부는 진단 입력을 그대로 쓴다 */
export function toRentSimulationRequest(rentMan: number): SimulationCreateRequest {
  return { overrides: { monthly_rent: Math.round(rentMan * 10_000) } };
}

/**
 * 놓았을 때 A13을 부를지. 마지막으로 서버에 보낸 월세와 같거나, 0원이거나, 진단 ID가 없으면 부르지 않는다.
 * 진단 ID는 진단 생성(A09)을 연결하면 생긴다(SCRUM-125). 그 전에는 실제 서버를 부르지 않는다.
 */
export function shouldSimulateRent({
  diagnosisId,
  rentMan,
  lastSentRentMan,
}: {
  diagnosisId: string | null;
  rentMan: number;
  lastSentRentMan: number | null;
}): boolean {
  if (!diagnosisId) return false;
  if (!Number.isFinite(rentMan) || Math.round(rentMan * 10_000) < MIN_RENT_WON) return false;
  return rentMan !== lastSentRentMan;
}

/**
 * 슬라이더 위 `손익분기` 표시(만원). 슬라이더는 사용자가 입력한 기준의 월세를 쓴다.
 * 손익분기 월세(A11·A13 affordable_rent, 이 월세면 월손익 0원)는 늘 부가세를 뺀 공급가라, 부가세 포함으로 입력했으면 1.1배로 바꿔 같은 기준에 맞춘다.
 * 예상 월매출이 없어 값이 없으면 null. 음수(월세가 없어도 적자)도 그대로 돌려준다.
 */
export function sliderAffordableMan(affordableRentWon: number | null, rentVatSeparate: boolean): number | null {
  if (affordableRentWon === null) return null;
  const won = rentVatSeparate ? affordableRentWon : (affordableRentWon * 11) / 10;
  return Math.round(won / 10_000);
}

/** 슬라이더 최대값의 바닥(만원) */
const SLIDER_MIN_MAX_MAN = 1000;
/** 최대값을 올림하는 단위(만원) */
const SLIDER_MAX_STEP_MAN = 50;

/**
 * 월세 슬라이더 최대값(만원). 1000만원, 입력한 월세의 2배, 손익분기 월세의 1.2배 중 큰 값을 50만원 단위로 올린다.
 * 손익분기 월세(슬라이더 기준, `sliderAffordableMan`)를 넣어 손익분기 표시가 늘 슬라이더 안에 보이게 한다.
 * 1.2배는 손익분기 표시가 오른쪽 끝에 붙지 않고, 그 값을 넘긴 손익도 볼 수 있게 두는 여유다.
 * 손익분기 월세가 없거나(매출 미입력) 0 이하(월세가 없어도 적자)면 반영하지 않는다.
 */
export function rentSliderMax(initialRentMan: number, affordableMan: number | null): number {
  const affordableRoom = affordableMan !== null && affordableMan > 0 ? (affordableMan * 6) / 5 : 0;
  const largest = Math.max(SLIDER_MIN_MAX_MAN, 2 * initialRentMan, affordableRoom);
  return SLIDER_MAX_STEP_MAN * Math.ceil(largest / SLIDER_MAX_STEP_MAN);
}

/**
 * `손익분기 월세로 맞추기` 버튼이 맞출 월세(만원, 입력한 부가세 기준). 10만원 단위로 내린다.
 * 반올림하면 손익분기를 넘어 적자가 날 수 있어(예: 1,155만원 → 1,160만원), 원 단위 값에서 바로 내린다.
 * 값이 없으면 null, 음수(월세가 없어도 적자)면 0.
 */
export function breakEvenRentButtonMan(affordableRentWon: number | null, rentVatSeparate: boolean): number | null {
  if (affordableRentWon === null) return null;
  const won = rentVatSeparate ? affordableRentWon : (affordableRentWon * 11) / 10;
  return Math.max(0, 10 * Math.floor(won / 100_000));
}
