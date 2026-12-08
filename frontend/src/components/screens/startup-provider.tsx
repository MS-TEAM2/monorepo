"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";

import { createDiagnosis, getDiagnosis, type DiagnosisDetail } from "@/lib/api/diagnoses";
import { ApiError } from "@/lib/api/errors";
import { toDiagnosisCreateRequest, toDiagnosisFormState } from "@/lib/diagnosis-costs";
import { holdsDeletedDiagnosis, reusableDiagnosisId, type SavedDiagnosisRequest } from "@/lib/diagnosis-edit";
import { buildDongSummary, calcLoss, calcProfit } from "@/lib/mock/startup/calc";
import { clearLegacyRecords } from "@/lib/legacy-records";
import { CATEGORIES, INITIAL_FORM, INITIAL_PIN, NEIGHBORHOODS } from "@/lib/mock/startup/data";
import { contractStageAfterNavigation } from "@/lib/contract-records";
import type { ContractDraft } from "@/lib/contract-upload";
import { withRegion } from "@/lib/map-region";
import { locateInSample } from "@/lib/sample-location";
import { getSessionVersion } from "@/lib/session";
import { useSessionVersion } from "@/lib/use-session";
import { isGlobalNavigation } from "@/lib/tab-state";
import { toSurvivalView, type SurvivalView } from "@/lib/survival-view";
import {
  clearSelection as clearSavedSelection,
  parseSelection,
  readSelectionRaw,
  saveSelection,
  type StartupSelection,
} from "@/lib/startup-selection";
import type {
  AppliedContract,
  Category,
  ContractField,
  ContractStage,
  CostParams,
  DongSummary,
  FormState,
  Neighborhood,
  Point,
  RadiusM,
  Report,
} from "@/lib/mock/startup/types";

type Setter<T> = (value: T | ((previous: T) => T)) => void;

export type StartupState = {
  neighborhood: Neighborhood;
  /** 사용자가 동네·업종·반경을 직접 고른 적이 있는지. 없으면 지도는 아무 조건도 반영하지 않는다 */
  hasSelection: boolean;
  /** 시작 선택 패널에서 세 값을 모두 고르면 한 번에 반영한다 */
  applySelection: (next: {
    neighborhood: Neighborhood;
    /** 지도에서 거를 업종들. 빈 배열이면 9종 전체 */
    categories: Category[];
    radiusM: RadiusM;
    pinCenter?: Point;
  }) => void;
  /** 상권 요약·진단에 쓰는 업종 1개. 지도에서 업종을 1개만 고르면 그 업종이 된다 */
  category: Category;
  /** 지도에서 거르는 업종들 (외식 9종 복수 선택, specs/area-map R3). 빈 배열이면 9종 전체 */
  categories: Category[];
  radiusM: RadiusM;
  pinCenter: Point;
  setPinCenter: (point: Point) => void;
  /** 진단용 업종만 바꾼다. 동네·반경·핀·지도 업종 필터는 그대로 둔다 (상권 요약 → 진단, SCRUM-212) */
  setCategory: (category: Category) => void;
  /** 고른 동네·업종·반경·핀을 모두 지운다. 상권 지도는 처음 들어온 상태로 돌아간다 */
  clearSelection: () => void;
  /**
   * 저장해 둔 선택값(sessionStorage 문자열)으로 되돌린다. null 이면 선택 없음.
   * 사용법 안내의 `예시로 따라 해보기`가 예시 상권을 고르기 전 선택으로 돌려놓을 때 쓴다.
   */
  restoreSelectionRaw: (raw: string | null) => void;
  dongSummary: DongSummary;
  formState: FormState;
  setFormState: Setter<FormState>;
  buildCostParams: (rentMan?: number | null) => CostParams;
  report: Report | null;
  /** 진단 생성(A09) 응답의 진단 ID. 월세 슬라이더의 A13 호출에 쓴다. 진단하기를 거치지 않았으면 null */
  diagnosisId: string | null;
  /** 보관한 진단의 위치·업종이 지금 선택값과 같을 때의 진단 ID. 계약 화면에는 이 값만 넘긴다 */
  matchedDiagnosisId: string | null;
  /** 결과 화면 제목의 위치·업종(진단 때 값)과 지금 선택값이 그와 다른지 (SCRUM-242) */
  reportPlace: DiagnosedPlace & { changed: boolean };
  /**
   * 진단 상세(A11)를 불러와 선택값·입력값·결과를 그 진단으로 바꾼다 (SCRUM-223).
   * 실패하면 아무것도 바꾸지 않고 ApiError 를 던진다. signal 이 취소됐거나 그사이 다른 진단을 열었으면 반영하지 않는다
   */
  /** 계정 전환 등으로 응답을 버렸으면 false */
  openDiagnosisById: (diagnosisId: string, signal?: AbortSignal) => Promise<boolean>;
  /**
   * `진단하기`: 진단 생성(A09)을 부르고 응답의 생존 추정으로 결과를 만든다 (SCRUM-125).
   * 실패하면 결과를 바꾸지 않고 ApiError 를 던진다. 화면은 입력 단계에서 다시 시도를 보여 준다.
   */
  /** 계정 전환 등으로 응답을 버렸으면 false */
  runDiagnosis: () => Promise<boolean>;
  /**
   * 지금 결과의 진단에 쓴 입력값(진단할 때 저장된 값). 결과 화면의 `입력값 보기`가 읽기만 한다 (SCRUM-247).
   * 결과 화면의 가정 계산(월세 슬라이더·중도 종료 조건)이나 입력 화면에서 바꾼 값은 반영하지 않는다. 진단 결과가 없으면 null
   */
  diagnosedForm: FormState | null;
  /** 결과가 없을 때 결과 화면을 열면 손익만 이 기기에서 계산해 둔다. 생존은 `진단하기 전` 상태다. 결과가 있으면 그대로 둔다 */
  prepareReport: () => void;
  sliderRentMan: number;
  initialRentMan: number;
  changeSliderRent: (rentMan: number) => void;
  contractStage: ContractStage;
  setContractStage: (stage: ContractStage) => void;
  contractFields: ContractField[];
  setContractFields: Setter<ContractField[]>;
  /** 올리기에서 넘긴 파일과 연결 진단. 저장하지 않는다. 분석기록에서 열었으면 null */
  contractDraft: ContractDraft | null;
  setContractDraft: (draft: ContractDraft | null) => void;
  appliedContract: AppliedContract | null;
  setAppliedContract: (contract: AppliedContract | null) => void;
  resetAll: () => void;
  /** 새로 진단하기: 진단 입력값과 결과를 처음 상태로 돌린다. 지도에서 고른 동·업종·반경은 그대로 둔다 */
  startNewDiagnosis: () => void;
  /** 새 계약서 검토하기: 계약서 단계·항목·반영값을 처음 상태로 돌린다 */
  startNewContract: () => void;
  /**
   * 지운 진단(A39)을 잊는다 (SCRUM-344). 들고 있는 진단이 그중에 있으면 그 ID 와 결과를 비운다.
   * 입력값과 지도 선택값은 그대로 둬, 다시 진단하면 새로 저장(A09)되고 계약서는 연결 없이 올라간다
   */
  forgetDiagnoses: (deletedIds: readonly string[]) => void;
};

const StartupContext = createContext<StartupState | null>(null);

const FIRST_NEIGHBORHOOD = NEIGHBORHOODS[0] as Neighborhood;
const FIRST_CATEGORY = CATEGORIES[0] as Category;

export type Selection = {
  neighborhood: Neighborhood;
  category: Category;
  categories: Category[];
  radiusM: RadiusM;
  pinCenter: Point;
};

const DEFAULT_SELECTION: Selection = {
  neighborhood: FIRST_NEIGHBORHOOD,
  category: FIRST_CATEGORY,
  categories: [],
  radiusM: 500,
  pinCenter: INITIAL_PIN,
};

const noSubscribe = () => () => {};

/** 저장값을 예시 데이터의 동네·업종으로 되살린다. 없는 동네·업종이면 null */
function restoreSelection(raw: string | null): Selection | null {
  const parsed = parseSelection(raw);
  return parsed ? selectionFrom(parsed) : null;
}

function toSaved(selection: Selection): StartupSelection {
  return {
    dongCode: selection.neighborhood.dongCode,
    categoryId: selection.category.id,
    categoryIds: selection.categories.map((c) => c.id),
    radiusM: selection.radiusM,
    pin: selection.pinCenter,
    dongName: selection.neighborhood.shortName,
    guName: selection.neighborhood.gu,
    ...(selection.neighborhood.pinAddress ? { address: selection.neighborhood.pinAddress } : {}),
    ...(selection.neighborhood.pinLabel ? { label: selection.neighborhood.pinLabel } : {}),
    ...(selection.neighborhood.pinLat !== undefined && selection.neighborhood.pinLng !== undefined
      ? { lat: selection.neighborhood.pinLat, lng: selection.neighborhood.pinLng }
      : {}),
  };
}

function costParamsFrom(formState: FormState, rentMan: number | null = null): CostParams {
  const toKrw = (value: string) => Math.max(0, Math.round(1e4 * (Number(value) || 0)));
  const rent = rentMan !== null ? rentMan : Number(formState.rentMan) || 0;
  const sales = formState.expectedSalesMan.trim();
  return {
    rentKrw: Math.round(1e4 * rent),
    maintenanceKrw: toKrw(formState.maintenanceMan),
    rentVatSeparate: formState.rentVatSeparate,
    laborKrw: toKrw(formState.laborMan),
    otherFixedKrw: toKrw(formState.otherFixedMan),
    variableCostRatePct: Number(formState.variableCostRate) || 0,
    expectedSalesKrw: sales === "" || Number(sales) <= 0 ? null : toKrw(sales),
    keyMoneyKrw: toKrw(formState.keyMoneyMan),
    facilityCostKrw: toKrw(formState.facilityCostMan),
    annualEscalationPct: Number(formState.annualEscalationPct) || 0,
    exitMonth: Math.max(1, Number(formState.exitMonth) || 12),
    remainingObligationMonths: Math.max(0, Number(formState.remainingObligationMonths) || 0),
    penaltyKrw: toKrw(formState.penaltyMan),
    restorationKrw: toKrw(formState.restorationMan),
    penaltyOverlapsRent: formState.penaltyOverlapsRent,
  };
}

/** 진단 입력으로 손익을 계산하고, 서버에서 받은 생존 결과를 붙인다. 진단하기·결과 화면 바로 열기·분석기록 다시 열기가 같이 쓴다 */
function buildReport(
  formState: FormState,
  rentMan: number,
  survival: SurvivalView = { status: "not_run" },
  dataAsOf: string | null = null,
): Report {
  const params = costParamsFrom(formState, rentMan);
  return { survival, dataAsOf, profit: calcProfit(params), loss: calcLoss(params) };
}

function selectionFrom(parsed: StartupSelection): Selection | null {
  const sample = NEIGHBORHOODS.find((n) => n.dongCode === parsed.dongCode);
  // 지도에서 고른 행정동 이름이 있으면 예시 동 데이터에 그 이름을 입힌다 (SCRUM-219)
  const named =
    sample && parsed.dongName && parsed.guName
      ? withRegion(sample, { dongName: parsed.dongName, guName: parsed.guName })
      : sample;
  // 고른 위치의 주소도 되살린다 (SCRUM-94)
  const neighborhood = named
    ? {
        ...named,
        ...(parsed.address ? { pinAddress: parsed.address } : {}),
        ...(parsed.label ? { pinLabel: parsed.label } : {}),
        ...(parsed.lat !== undefined && parsed.lng !== undefined ? { pinLat: parsed.lat, pinLng: parsed.lng } : {}),
      }
    : named;
  const category = CATEGORIES.find((c) => c.id === parsed.categoryId);
  if (!neighborhood || !category) return null;
  const categories = (parsed.categoryIds ?? [])
    .map((id) => CATEGORIES.find((c) => c.id === id))
    .filter((c): c is Category => c !== undefined);
  return { neighborhood, category, categories, radiusM: parsed.radiusM, pinCenter: parsed.pin };
}

/** 보관 중인 진단. basis 는 그 진단의 위치·업종이다 */
/** 보관한 진단. basis 는 위치·업종 비교용, place 는 결과 화면 제목에 쓰는 진단 때 위치·업종이다 (SCRUM-242) */
export type HeldDiagnosis = { id: string; basis: string; place: DiagnosedPlace };
export type DiagnosedPlace = Pick<Selection, "neighborhood" | "category">;

/** 진단 결과로 보관할 값. 진단 때 선택값에서 비교용 문자열과 위치·업종을 함께 남긴다 */
export function holdDiagnosis(id: string, selection: Selection): HeldDiagnosis {
  return {
    id,
    basis: diagnosisBasis(selection),
    place: { neighborhood: selection.neighborhood, category: selection.category },
  };
}

/**
 * 결과 화면 제목에 쓸 위치·업종 (SCRUM-242). 보관한 진단이 있으면 그 진단 때 값이라 제목과 수치가 같은 진단을 가리킨다.
 * changed: 지금 지도에서 고른 위치·업종이 진단 때와 다른지. 반경·지도 업종 필터는 진단에 쓰지 않아 보지 않는다.
 * 진단 없이 계산만 해 둔 결과면 지금 선택값을 쓴다
 */
export function reportPlace(held: HeldDiagnosis | null, selection: Selection): DiagnosedPlace & { changed: boolean } {
  if (!held) return { neighborhood: selection.neighborhood, category: selection.category, changed: false };
  return { ...held.place, changed: matchingDiagnosisId(held, selection) === null };
}

/** 선택값과 입력값으로 만든 진단 생성(A09) 요청. 테스트가 보낸 좌표를 확인한다 */
export function diagnosisRequest({ neighborhood, category }: Selection, form: FormState) {
  return toDiagnosisCreateRequest({
    // 검색·지도로 고른 위치는 그 주소(카카오, 없으면 `행정동명 선택 위치`)를 보낸다 (SCRUM-94)
    // 좌표도 고른 자리의 것을 보낸다. 예시 동을 그대로 골랐으면 기준점이다 (SCRUM-298)
    location: {
      address: neighborhood.pinAddress ?? neighborhood.addr,
      lat: neighborhood.pinLat ?? neighborhood.lat,
      lng: neighborhood.pinLng ?? neighborhood.lng,
    },
    categoryId: category.id,
    form,
  });
}

/** 진단을 가르는 위치·업종. 반경과 지도 업종 필터는 진단에 보내지 않아 넣지 않는다 */
export function diagnosisBasis({ neighborhood, category, pinCenter }: Selection): string {
  return JSON.stringify([
    neighborhood.dongCode,
    neighborhood.pinAddress ?? neighborhood.addr,
    pinCenter.x,
    pinCenter.y,
    category.id,
  ]);
}

/** 지금 선택값과 위치·업종이 같은 진단의 ID. 다르거나 보관한 진단이 없으면 null */
export function matchingDiagnosisId(
  held: Pick<HeldDiagnosis, "id" | "basis"> | null,
  selection: Selection,
): string | null {
  return held && held.basis === diagnosisBasis(selection) ? held.id : null;
}

/**
 * 진단 상세(A11)의 위치·업종을 지도 선택값으로 바꾼다. 반경은 응답에 없어 500m 다.
 * 예시 지도에 그릴 수 없는 위치나 모르는 업종이면 null
 */
export function selectionFromDiagnosis(
  detail: Pick<DiagnosisDetail, "address" | "lat" | "lng" | "category_id" | "dong_code" | "dong_name" | "gu_name">,
): Selection | null {
  const located = locateInSample(detail);
  const base = located?.neighborhood ?? NEIGHBORHOODS.find((n) => n.dongCode === detail.dong_code);
  const category = CATEGORIES.find((c) => c.id === detail.category_id);
  if (!base || !category) return null;
  const named = withRegion(base, { dongName: detail.dong_name, guName: detail.gu_name });
  return {
    // 진단한 자리의 좌표를 되살려, 다시 진단해도 같은 자리로 계산한다 (SCRUM-298)
    neighborhood: { ...named, pinAddress: detail.address, pinLat: detail.lat, pinLng: detail.lng },
    category,
    categories: [category],
    radiusM: DEFAULT_SELECTION.radiusM,
    pinCenter: located?.pin ?? INITIAL_PIN,
  };
}

/**
 * 화면 시안(SCRUM-191)이 함께 쓰는 상태. 고른 동네·업종·반경, 진단 입력, 계약서 단계를 화면 사이에 유지한다.
 * 실제 API가 연결되면 각 화면이 API 결과를 쓰도록 바꾼다.
 */
export function StartupProvider({ children }: { children: ReactNode }) {
  const sessionVersion = useSessionVersion();
  // 예전에 이 브라우저에 쌓던 분석기록을 한 번 지운다. 기록은 서버 목록(A10·A32)만 쓴다 (SCRUM-284)
  useEffect(() => clearLegacyRecords(), []);
  // 선택값(동네·업종·반경·핀)은 이 탭의 sessionStorage 에도 둔다. 로그인하러 사이트를 떠났다 와도 되살린다
  // (Notion 기획서 2장). 정적 HTML 은 기본값으로 그리고 브라우저에서 저장값으로 맞춘다
  const savedRaw = useSyncExternalStore(
    noSubscribe,
    () => readSelectionRaw(),
    () => null,
  );
  const saved = useMemo(() => restoreSelection(savedRaw), [savedRaw]);
  const [chosen, setChosen] = useState<Selection | null>(null);
  const selection = chosen ?? saved ?? DEFAULT_SELECTION;
  const { neighborhood, category, categories, radiusM, pinCenter } = selection;
  const choose = useCallback(
    (patch: Partial<Selection>) => {
      const next = { ...selection, ...patch };
      setChosen(next);
      saveSelection(toSaved(next));
    },
    [selection],
  );
  const setPinCenter = useCallback((next: Point) => choose({ pinCenter: next }), [choose]);
  const setCategory = useCallback((next: Category) => choose({ category: next }), [choose]);
  const [formState, setFormState] = useState<FormState>(INITIAL_FORM);
  const [report, setReport] = useState<Report | null>(null);
  const [heldDiagnosis, setHeldDiagnosis] = useState<HeldDiagnosis | null>(null);
  // 마지막으로 저장했거나 불러온 진단과 그때의 A09 요청. 같은 값으로 다시 진단하면 새로 저장하지 않는다 (SCRUM-247)
  const [savedRequest, setSavedRequest] = useState<SavedDiagnosisRequest | null>(null);
  const [diagnosedForm, setDiagnosedForm] = useState<FormState | null>(null);
  const diagnosisId = heldDiagnosis?.id ?? null;
  const matchedDiagnosisId = matchingDiagnosisId(heldDiagnosis, selection);
  const placeOfReport = useMemo(() => reportPlace(heldDiagnosis, selection), [heldDiagnosis, selection]);
  // 보관한 진단을 바꿀 때마다 올려, 그 전에 보낸 A11 의 늦은 응답은 반영하지 않는다
  const restoreRequest = useRef(0);
  const [sliderRentMan, setSliderRentMan] = useState(250);
  const [initialRentMan, setInitialRentMan] = useState(250);
  const [contractStage, setContractStage] = useState<ContractStage>("upload");
  // 계약서 화면을 떠나면 조건 확인·결과 단계를 올리기로 되돌린다. 단, 글로벌 네비게이션(하단 탭·메뉴)으로 떠날 때는
  // 보던 단계를 그대로 둔다. 탭을 다녀와도 하던 검토가 이어져야 한다 (SCRUM-379)
  const pathname = usePathname();
  const [stagePath, setStagePath] = useState(pathname);
  if (pathname !== stagePath) {
    setStagePath(pathname);
    if (!isGlobalNavigation()) {
      setContractStage((stage) => contractStageAfterNavigation(stage, stagePath, pathname));
    }
  }
  const [contractFields, setContractFields] = useState<ContractField[]>([]);
  const [appliedContract, setAppliedContract] = useState<AppliedContract | null>(null);
  const [contractDraft, setContractDraft] = useState<ContractDraft | null>(null);

  // 로그인 상태가 계속 logged_in 이어도 토큰이 A→B 로 바뀌면 계정 소유 상태를 같은 렌더에서 비운다.
  // 선택한 위치·업종은 로그인 복귀에 필요한 공개 입력이라 유지한다.
  const [stateSessionVersion, setStateSessionVersion] = useState(sessionVersion);
  if (stateSessionVersion !== sessionVersion) {
    setStateSessionVersion(sessionVersion);
    setFormState(INITIAL_FORM);
    setReport(null);
    setHeldDiagnosis(null);
    setSavedRequest(null);
    setDiagnosedForm(null);
    const initialRent = Number(INITIAL_FORM.rentMan) || 0;
    setInitialRentMan(initialRent);
    setSliderRentMan(initialRent);
    setContractStage("upload");
    setContractFields([]);
    setContractDraft(null);
    setAppliedContract(null);
  }

  const dongSummary = useMemo(() => buildDongSummary(neighborhood, category), [neighborhood, category]);

  const buildCostParams = useCallback(
    (rentMan: number | null = null): CostParams => costParamsFrom(formState, rentMan),
    [formState],
  );

  const value = useMemo<StartupState>(
    () => ({
      neighborhood,
      hasSelection: chosen !== null || saved !== null,
      applySelection: ({ categories: nextCategories, ...next }) =>
        choose({
          pinCenter: INITIAL_PIN,
          ...next,
          categories: nextCategories,
          // 업종을 1개만 고르면 상권 요약·진단도 그 업종으로 본다. 여러 개거나 전체면 이전 업종을 그대로 둔다
          category: nextCategories.length === 1 ? (nextCategories[0] as Category) : category,
        }),
      category,
      categories,
      radiusM,
      pinCenter,
      setPinCenter,
      setCategory,
      clearSelection: () => {
        clearSavedSelection();
        setChosen(null);
      },
      restoreSelectionRaw: (raw) => {
        const restored = restoreSelection(raw);
        if (!restored) {
          clearSavedSelection();
          setChosen(null);
          return;
        }
        setChosen(restored);
        saveSelection(toSaved(restored));
      },
      dongSummary,
      formState,
      setFormState,
      buildCostParams,
      report,
      diagnosisId,
      matchedDiagnosisId,
      reportPlace: placeOfReport,
      diagnosedForm,
      openDiagnosisById: async (id, signal) => {
        const generation = restoreRequest.current;
        const startedSession = getSessionVersion();
        if (sessionVersion !== startedSession) return false;
        let detail: DiagnosisDetail;
        try {
          detail = await getDiagnosis(id, signal);
        } catch (error) {
          if (startedSession !== getSessionVersion()) return false;
          throw error;
        }
        if (signal?.aborted || generation !== restoreRequest.current || startedSession !== getSessionVersion()) {
          return false;
        }
        const restored = selectionFromDiagnosis(detail);
        if (!restored) throw new ApiError("not_found", null);
        restoreRequest.current += 1;
        const form = toDiagnosisFormState(detail);
        const rent = Number(form.rentMan);
        setChosen(restored);
        saveSelection(toSaved(restored));
        setFormState(form);
        setHeldDiagnosis(holdDiagnosis(detail.id, restored));
        setSavedRequest({ id: detail.id, request: diagnosisRequest(restored, form) });
        setDiagnosedForm(form);
        setInitialRentMan(rent);
        setSliderRentMan(rent);
        const survival = toSurvivalView(detail.survival, detail.factors);
        setReport(buildReport(form, rent, survival, detail.data_basis.stores));
        return true;
      },
      runDiagnosis: async () => {
        const generation = restoreRequest.current;
        const startedSession = getSessionVersion();
        if (sessionVersion !== startedSession) return false;
        const rent = Math.max(0, Number(formState.rentMan) || 0);
        const request = diagnosisRequest(selection, formState);
        // 저장된 진단과 위치·업종·면적·비용이 모두 같으면 새로 저장(A09)하지 않고 그 진단(A11)을 다시 연다 (SCRUM-247)
        const reuseId = reusableDiagnosisId(savedRequest, request);
        let detail: DiagnosisDetail;
        try {
          detail = reuseId ? await getDiagnosis(reuseId) : await createDiagnosis(request);
        } catch (error) {
          if (startedSession !== getSessionVersion()) return false;
          throw error;
        }
        if (generation !== restoreRequest.current || startedSession !== getSessionVersion()) return false;
        const survival = toSurvivalView(detail.survival, detail.factors);
        restoreRequest.current += 1;
        setReport(buildReport(formState, rent, survival, detail.data_basis.stores));
        setHeldDiagnosis(holdDiagnosis(detail.id, selection));
        setSavedRequest({ id: detail.id, request });
        setDiagnosedForm(formState);
        setInitialRentMan(rent);
        setSliderRentMan(rent);
        return true;
      },
      prepareReport: () => {
        const rent = Math.max(0, Number(formState.rentMan) || 0);
        // 진단하기 직후에는 이 함수가 이전 화면의 값(report 없음)으로 불릴 수 있어, 있는 결과를 덮어쓰지 않게 이전 값으로 판단한다
        setReport((previous) => previous ?? buildReport(formState, rent));
        if (!report) {
          setInitialRentMan(rent);
          setSliderRentMan(rent);
        }
      },
      sliderRentMan,
      initialRentMan,
      changeSliderRent: (rent) => {
        setSliderRentMan(rent);
        const params = buildCostParams(rent);
        setReport((previous) =>
          previous ? { ...previous, profit: calcProfit(params), loss: calcLoss(params) } : previous,
        );
      },
      contractStage,
      setContractStage,
      contractFields,
      setContractFields,
      contractDraft,
      setContractDraft,
      appliedContract,
      setAppliedContract,
      resetAll: () => {
        restoreRequest.current += 1;
        setFormState(INITIAL_FORM);
        setReport(null);
        setHeldDiagnosis(null);
        setSavedRequest(null);
        setDiagnosedForm(null);
        const initialRent = Number(INITIAL_FORM.rentMan) || 0;
        setInitialRentMan(initialRent);
        setSliderRentMan(initialRent);
        setContractStage("upload");
        setContractFields([]);
        setContractDraft(null);
        setAppliedContract(null);
      },
      startNewDiagnosis: () => {
        restoreRequest.current += 1;
        setFormState(INITIAL_FORM);
        setReport(null);
        setHeldDiagnosis(null);
        setSavedRequest(null);
        setDiagnosedForm(null);
        const rent = Number(INITIAL_FORM.rentMan) || 0;
        setInitialRentMan(rent);
        setSliderRentMan(rent);
      },
      startNewContract: () => {
        setContractStage("upload");
        setContractFields([]);
        setContractDraft(null);
        setAppliedContract(null);
      },
      forgetDiagnoses: (deletedIds) => {
        if (!holdsDeletedDiagnosis(deletedIds, { heldId: diagnosisId, savedId: savedRequest?.id ?? null })) return;
        restoreRequest.current += 1;
        setReport(null);
        setHeldDiagnosis(null);
        setSavedRequest(null);
        setDiagnosedForm(null);
      },
    }),
    [
      choose,
      chosen,
      saved,
      setPinCenter,
      setCategory,
      neighborhood,
      category,
      categories,
      radiusM,
      pinCenter,
      dongSummary,
      formState,
      buildCostParams,
      report,
      diagnosisId,
      matchedDiagnosisId,
      placeOfReport,
      sliderRentMan,
      initialRentMan,
      contractStage,
      contractFields,
      contractDraft,
      appliedContract,
      selection,
      savedRequest,
      diagnosedForm,
      sessionVersion,
    ],
  );

  return <StartupContext.Provider value={value}>{children}</StartupContext.Provider>;
}

export function useStartup(): StartupState {
  const context = useContext(StartupContext);
  if (!context) throw new Error("useStartup 은 StartupProvider 안에서만 쓸 수 있습니다.");
  return context;
}

/** 프로바이더 밖(헤더 단위 테스트 등)에서도 쓸 수 있는 버전. 없으면 null */
export function useOptionalStartup(): StartupState | null {
  return useContext(StartupContext);
}
