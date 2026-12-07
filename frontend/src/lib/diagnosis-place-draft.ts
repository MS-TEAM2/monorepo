import type { Category, Neighborhood, Point, RadiusM } from "@/lib/mock/startup/types";

/**
 * 진단 입력의 `변경` 창에서 고르는 조건 (상권·분석 범위·업종).
 * 창 안에서만 들고 있다가 `적용`을 누르면 공통 선택값(StartupProvider)에 반영한다. 닫으면 버린다.
 * 진단은 업종 1개로 하므로 업종은 하나만 고른다.
 */
export type PlaceDraft = {
  neighborhood: Neighborhood;
  pin: Point;
  radiusM: RadiusM;
  category: Category;
};

type CurrentSelection = {
  neighborhood: Neighborhood;
  pinCenter: Point;
  radiusM: RadiusM;
  category: Category;
  /** 지도에서 거르는 업종들. 빈 배열이면 9종 전체 */
  categories: readonly Category[];
};

export function placeDraftFrom(current: CurrentSelection): PlaceDraft {
  return {
    neighborhood: current.neighborhood,
    pin: current.pinCenter,
    radiusM: current.radiusM,
    category: current.category,
  };
}

function samePlace(a: Neighborhood, b: Neighborhood): boolean {
  return (
    a.dongCode === b.dongCode &&
    a.name === b.name &&
    a.pinAddress === b.pinAddress &&
    a.pinLat === b.pinLat &&
    a.pinLng === b.pinLng
  );
}

/** 창을 연 뒤 바꾼 값이 있는지. 없으면 `적용`을 막는다 */
export function isPlaceDraftChanged(draft: PlaceDraft, current: CurrentSelection): boolean {
  return (
    !samePlace(draft.neighborhood, current.neighborhood) ||
    draft.pin.x !== current.pinCenter.x ||
    draft.pin.y !== current.pinCenter.y ||
    draft.radiusM !== current.radiusM ||
    draft.category.id !== current.category.id
  );
}

/**
 * `적용`할 때 applySelection 에 넘길 값.
 * 진단 업종을 바꿨으면 지도 업종도 그 1개로 맞춘다(applySelection 은 업종이 1개일 때 진단 업종으로 삼는다).
 * 바꾸지 않았으면 지도 업종을 그대로 둔다. 단, 지도 업종이 다른 업종 1개뿐이면 진단 업종이 그 업종으로 바뀌므로 진단 업종으로 맞춘다.
 */
export function selectionFromPlaceDraft(
  draft: PlaceDraft,
  current: Pick<CurrentSelection, "category" | "categories">,
): { neighborhood: Neighborhood; categories: Category[]; radiusM: RadiusM; pinCenter: Point } {
  const [onlyCategory] = current.categories;
  const keepCategories =
    draft.category.id === current.category.id &&
    !(current.categories.length === 1 && onlyCategory?.id !== draft.category.id);
  return {
    neighborhood: draft.neighborhood,
    categories: keepCategories ? [...current.categories] : [draft.category],
    radiusM: draft.radiusM,
    pinCenter: draft.pin,
  };
}
