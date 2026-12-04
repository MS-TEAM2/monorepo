import type { SurvivalView } from "@/lib/survival-view";

/**
 * 화면 시안(SCRUM-191)의 예시 데이터 타입. 실제 API가 연결되면 openapi 타입으로 바꾼다.
 */

export type Point = { x: number; y: number };

export type Category = {
  id: string;
  label: string;
  /** 3년 생존확률 업종 기준선(%) */
  baseline3y: number;
  avgSalesBase: number;
  openRateBase: number;
  closeRateBase: number;
  franchiseBase: number;
  /** 추천 면적 최소·최대(㎡)와 설명 */
  areaRec: readonly [number, number, string];
};

export type Neighborhood = {
  dongCode: string;
  name: string;
  gu: string;
  shortName: string;
  addr: string;
  /** 지도·검색으로 고른 위치의 주소 (카카오, 없으면 `행정동명 선택 위치`). 예시 동을 그대로 고르면 없다 (SCRUM-94) */
  pinAddress?: string;
  /** 검색 후보를 골라 정한 관심 상권 이름 (상호명이나 짧은 주소). 지도에서 고르면 없다 (SCRUM-94) */
  pinLabel?: string;
  /**
   * 지도·검색·현재 위치로 고른 위치의 실제 위경도. 진단(A09)에 이 좌표를 보낸다 (SCRUM-298).
   * 예시 동을 그대로 고르면 없고, 그때는 기준점(lat·lng)을 쓴다
   */
  pinLat?: number;
  pinLng?: number;
  tag: string;
  lat: number;
  lng: number;
  floatingPopDaily: number;
  timeDist: readonly number[];
  salesMultiplier: number;
  densityFactor: number;
  turnoverAdj: number;
  similarStoreBase: number;
  mapStyle: {
    riverPath: string;
    parkPolys: readonly string[];
    mainRoadA: string;
    mainRoadB: string;
    landmark: string;
    station: { name: string; x: number; y: number };
  };
};

export type RadiusM = 150 | 300 | 500 | 1000;

export type Store =
  | {
      id: string;
      status: "active";
      name: string;
      categoryLabel: string;
      /** 업종 id. 말풍선 아이콘을 고르는 데 쓴다 */
      categoryId?: string;
      /** 인허가 연도. API 원천 값이 없으면 null */
      licenseYear: number | null;
      openedWithin1y: boolean;
      x: number;
      y: number;
      /** 실제 좌표(WGS84). API(A05)로 받은 매장만 있다. 가까운 지하철역(A42)을 찾을 때 쓴다 */
      lat?: number;
      lng?: number;
    }
  /**
   * 최근 1년 안에 폐업한 매장. 상호는 서버(A05)가 한 글자를 가려서 주므로 받은 그대로 보여 준다.
   * `closedOn` 은 API(A05)가 줄 때만 있다
   */
  | {
      id: string;
      status: "closed_1y";
      name: string;
      categoryLabel: string;
      categoryId?: string;
      closedOn?: string;
      x: number;
      y: number;
    };

export type RadiusStats = { activeCount: number; open1yCount: number; close1yCount: number };

export type TimeSlot = { slot: string; pct: number };

export type DongSummary = {
  quarter: string;
  floatingPopDaily: number;
  timeSlots: TimeSlot[];
  peakSlot: string;
  avgSalesMan: number;
  similarStoreDenominator: number;
  openRate: number;
  closeRate: number;
  franchiseRatio: number;
};

/** 진단 입력 폼. 금액은 만원 단위 문자열 */
export type FormState = {
  areaM2: string;
  depositMan: string;
  rentMan: string;
  maintenanceMan: string;
  rentVatSeparate: boolean;
  laborMan: string;
  otherFixedMan: string;
  variableCostRate: string;
  expectedSalesMan: string;
  keyMoneyMan: string;
  facilityCostMan: string;
  annualEscalationPct: string;
  exitMonth: string;
  remainingObligationMonths: string;
  penaltyMan: string;
  restorationMan: string;
  penaltyOverlapsRent: boolean;
};

/** 계산에 넘기는 값. 금액은 원 단위 */
export type CostParams = {
  rentKrw: number;
  maintenanceKrw: number;
  rentVatSeparate: boolean;
  laborKrw: number;
  otherFixedKrw: number;
  variableCostRatePct: number;
  expectedSalesKrw: number | null;
  keyMoneyKrw: number;
  facilityCostKrw: number;
  annualEscalationPct: number;
  exitMonth: number;
  remainingObligationMonths: number;
  penaltyKrw: number;
  restorationKrw: number;
  penaltyOverlapsRent: boolean;
};

export type ProfitResult = {
  monthlyFixedCostKrw: number;
  effectiveRentKrw: number;
  bepSalesKrw: number;
  expectedMonthlyProfitKrw: number | null;
  affordableRentKrw: number | null;
  marginRatio: number;
  isDeficitWithoutRent: boolean;
  hasExpectedSales: boolean;
};

export type LossResult = {
  totalConservativeLossKrw: number;
  sunkInitialKrw: number;
  cumulativeOperatingLossKrw: number;
  postExitRentBurdenKrw: number;
  penaltyKrw: number;
  restorationKrw: number;
  penaltyOverlapsRent: boolean;
  hasSales: boolean;
};

export type Report = {
  /** 서버(A09·A11)가 준 생존 추정을 화면용으로 바꾼 값 (lib/survival-view) */
  survival: SurvivalView;
  /** 진단에 쓴 점포 자료 기준일. 서버 응답이 없으면 null */
  dataAsOf: string | null;
  profit: ProfitResult;
  loss: LossResult;
};

export type RiskClause = {
  id: string;
  severity: "high" | "mid";
  title: string;
  source: string;
  reason: string;
  law: string;
  checkPoint: string;
  question: string;
};

/** 입력 칸 종류. 없으면 numeric 에 따라 숫자·글자 칸이다 */
export type ContractFieldKind = "date" | "vat" | "termination" | "restoration";

export type YesNo = "" | "yes" | "no";

/** 중도해지·원상복구의 나머지 항목 (A17 객체 값). 입력 칸의 글자 그대로 둔다 */
export type ContractFieldDetail = {
  allowed?: YesNo;
  noticeMonths?: string;
  coversRent?: YesNo;
  scope?: string;
};

export type ContractField = {
  key: string;
  kind?: ContractFieldKind;
  /** 근거가 있는 쪽 (A16 page_no) */
  page?: number | null;
  /** 신뢰도 정보가 없으면 true */
  confUnknown?: boolean;
  /** 서버가 값을 비워 보내 직접 입력해야 하면 true (A16) */
  needsInput?: boolean;
  detail?: ContractFieldDetail;
  label: string;
  unit: string;
  numeric: boolean;
  value: number | string | null;
  conf: number;
  src: string;
  ok: boolean;
  input: string;
};

export type ContractStage = "upload" | "review" | "result";

/** S08에 반영한 계약 조건 */
export type AppliedContract = Record<string, string | number>;

export type BusinessTypeId = "restaurant" | "cafe" | "bakery" | "delivery" | "pub" | "deli";

export type BusinessType = {
  id: BusinessTypeId;
  name: string;
  type: string;
  edu: string;
  eduUrl: string;
  hrs: number;
  desc: string;
};

export type ConditionKey = "franchise" | "staff" | "big" | "lpg" | "delivery" | "alcohol";

export type ChecklistTag = "법적 의무" | "조건부" | "권장";

export type ChecklistItem = {
  id: string;
  /** 제목 */
  t: string;
  /** 설명 */
  w: string;
  tag: ChecklistTag;
  /** 조건 때문에 추가된 이유 */
  why?: string;
  warn?: boolean;
  /** 화면 안 이동 */
  action?: "map" | "contract";
  go?: string;
  /** 바깥 기관 [이름, 주소] */
  ext?: readonly [string, string];
};

export type ChecklistGroup = { name: string; items: ChecklistItem[] };

export type PolicyCategory = "전체" | "자금" | "보증" | "교육" | "컨설팅";

export type Policy = {
  cat: Exclude<PolicyCategory, "전체">;
  title: string;
  org: string;
  who: string;
  what: string;
  url: string;
  host: string;
};
