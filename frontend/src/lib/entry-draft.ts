import type { Category, Neighborhood, Point, RadiusM } from "@/lib/mock/startup/types";

/** 분석 범위의 기준. 반경이면 핀 중심 원, 행정동이면 관심 상권이 속한 행정동 경계 안을 본다 */
export type AreaBasis = "radius" | "dong";

/**
 * 상권 지도 시작 선택 패널의 조건. 관심 상권(동·핀)까지 고르면 바꾸는 즉시 지도에 반영한다 (SCRUM-219).
 * pin 은 관심 상권의 중심점이다. 동을 목록에서 고르면 그 동의 기본 위치, 현재 위치·지도에서 고르면 그 위치다.
 * 업종은 외식 9종 복수 선택이고 비어 있으면 9종 전체, 반경은 기본 500m다 (specs/area-map R3).
 */
export type EntryDraft = {
  neighborhood: Neighborhood | null;
  categories: Category[];
  radiusM: RadiusM;
  /** 분석 범위 기준. 기본은 반경 */
  areaBasis: AreaBasis;
  pin: Point | null;
};

export type CompleteEntryDraft = EntryDraft & { neighborhood: Neighborhood; pin: Point };

export const DEFAULT_RADIUS_M: RadiusM = 500;

export const EMPTY_DRAFT: EntryDraft = {
  neighborhood: null,
  categories: [],
  radiusM: DEFAULT_RADIUS_M,
  areaBasis: "radius",
  pin: null,
};

/** 관심 상권(위치)만 고르면 지도에 반영할 수 있다. 업종은 비면 9종 전체, 반경은 기본값이 있다 */
export function isCompleteDraft(draft: EntryDraft): draft is CompleteEntryDraft {
  return draft.neighborhood !== null && draft.pin !== null;
}

export type MapLayers = {
  /** 관심 상권의 위치(핀·역 이름) */
  pin: boolean;
  /** 분석 반경 원 */
  radius: boolean;
  /** 영업·폐업 매장 점과 매장 목록 */
  stores: boolean;
  /** 왼쪽 아래 상권 요약 결과 */
  summary: boolean;
};

/**
 * 지도에 무엇을 그릴지 정한다. 관심 상권을 고르기 전에는 바탕 지도만 그린다.
 * 조건이 반영되면 위치·반경·매장을, `분석하기`까지 누르면 상권 요약도 보여 준다.
 */
export function mapLayers(input: { applied: boolean; analyzed: boolean }): MapLayers {
  return {
    pin: input.applied,
    radius: input.applied,
    stores: input.applied,
    summary: input.applied && input.analyzed,
  };
}

/**
 * auto-apply: 처음 세 항목을 다 골랐다. change: 이미 반영된 조건을 하나 바꿨다(바로 반영, SCRUM-219).
 * analyze: `분석하기`를 눌렀다.
 */
export type PanelAction = "auto-apply" | "change" | "analyze";

/**
 * 조건을 반영한 뒤 시작 선택 패널을 접을지 (SCRUM-207).
 * 처음 세 항목을 다 고르거나 `분석하기`를 누르면 접어 지도·분석 결과를 가리지 않게 한다.
 * 이미 반영된 조건을 바꿀 때는 이어서 다른 값도 바꿔 볼 수 있게 펼친 채로 둔다.
 */
export function collapsesPanel(action: PanelAction): boolean {
  return action !== "change";
}

/**
 * 조건을 반영한 뒤 상권 요약(분석 결과) 창을 펼칠지 (SCRUM-213).
 * `분석하기`는 누를 때마다 결과를 보여 줘야 하므로, 사용자가 앞서 창을 접어 두었어도 다시 펼친다.
 */
export function opensSummary(action: PanelAction): boolean {
  return action === "analyze";
}
